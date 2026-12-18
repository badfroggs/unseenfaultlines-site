#!/usr/bin/env python3
"""Sync episode titles on unseenfaultlines.com from YouTube (read-only).

YouTube is the single source of truth for episode titles. For every episode
already published in src/content/episodes/*.json, this reads the video's
current title from YouTube Data API v3 (videos.list, part=snippet,status)
and updates ONLY the top-level "title" field when it differs.

Guardrails:
- Only video IDs already present in src/content/episodes/*.json are queried.
- A video missing from the API response, not public (private, unlisted or
  scheduled), or with a blank title is skipped and its file is left alone.
- No files are added or removed; no field other than "title" is changed.
- Only the title's JSON string literal is rewritten, so every other byte
  (indentation, key order, escaping, trailing newline) stays identical.

Needs env YOUTUBE_API_KEY (a read-only YouTube Data API v3 key).
Usage: python3 scripts/sync-youtube-titles.py [--dry-run]
"""
import argparse
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

API_BASE = "https://www.googleapis.com/youtube/v3"
TITLE_PREFIX = ' "title":'  # top-level keys are indented by exactly one space
BATCH = 50


def load_episodes(episodes_dir):
    episodes = []
    for path in sorted(episodes_dir.glob("*.json")):
        raw = path.read_bytes().decode("utf-8")
        data = json.loads(raw)
        video_id = data.get("video_id") if isinstance(data, dict) else None
        title = data.get("title") if isinstance(data, dict) else None
        if not isinstance(video_id, str) or not video_id.strip() or not isinstance(title, str):
            raise ValueError(f"{path.name}: missing video_id or title")
        episodes.append((path, raw, video_id.strip(), title))
    return episodes


def fetch_videos(video_ids, api_key, api_base):
    """Return {video_id: item} for requested IDs only. Never includes the key in errors."""
    wanted = set(video_ids)
    found = {}
    for i in range(0, len(video_ids), BATCH):
        query = urllib.parse.urlencode({
            "part": "snippet,status",
            "id": ",".join(video_ids[i:i + BATCH]),
            "maxResults": BATCH,
            "key": api_key,
        })
        req = urllib.request.Request(f"{api_base.rstrip('/')}/videos?{query}",
                                     headers={"Accept": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                payload = json.load(resp)
        except urllib.error.HTTPError as exc:
            raise RuntimeError(f"YouTube API request failed: HTTP {exc.code}") from None
        except (urllib.error.URLError, TimeoutError, OSError):
            raise RuntimeError("YouTube API request failed: network error") from None
        except ValueError:
            raise RuntimeError("YouTube API returned invalid JSON") from None
        items = payload.get("items") if isinstance(payload, dict) else None
        if not isinstance(items, list):
            raise RuntimeError("YouTube API returned an unexpected response")
        for item in items:
            if isinstance(item, dict) and item.get("id") in wanted:
                found[item["id"]] = item
    return found


def replace_title(raw, old_title, new_title):
    lines = raw.split("\n")
    idx = [n for n, line in enumerate(lines) if line.startswith(TITLE_PREFIX)]
    if len(idx) != 1:
        raise ValueError("expected exactly one top-level title line")
    line = lines[idx[0]]
    start = len(TITLE_PREFIX)
    while start < len(line) and line[start] in " \t":
        start += 1
    value, end = json.JSONDecoder().raw_decode(line, start)
    if value != old_title:
        raise ValueError("title literal does not match parsed title")
    lines[idx[0]] = line[:start] + json.dumps(new_title, ensure_ascii=False) + line[end:]
    updated = "\n".join(lines)
    check = json.loads(updated)
    if check.get("title") != new_title:
        raise ValueError("rewritten file failed verification")
    return updated


def main(argv=None):
    root = Path(__file__).resolve().parent.parent
    ap = argparse.ArgumentParser(description="Sync episode titles from public YouTube videos.")
    ap.add_argument("--dry-run", action="store_true", help="show changes without writing files")
    ap.add_argument("--episodes-dir", type=Path, default=root / "src" / "content" / "episodes")
    ap.add_argument("--api-base", default=API_BASE, help=argparse.SUPPRESS)  # for tests
    args = ap.parse_args(argv)

    api_key = os.environ.get("YOUTUBE_API_KEY", "").strip()
    if not api_key:
        print("error: YOUTUBE_API_KEY is not set", file=sys.stderr)
        return 2

    try:
        episodes = load_episodes(args.episodes_dir)
    except (OSError, ValueError) as exc:
        print(f"error: cannot read episodes: {exc}", file=sys.stderr)
        return 1
    if not episodes:
        print("error: no episode files found", file=sys.stderr)
        return 1

    ids = list(dict.fromkeys(e[2] for e in episodes))
    try:
        videos = fetch_videos(ids, api_key, args.api_base)
    except RuntimeError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1

    changed = unchanged = skipped = 0
    reasons = {}

    def skip(name, vid, reason):
        nonlocal skipped
        skipped += 1
        reasons[reason] = reasons.get(reason, 0) + 1
        print(f"skip {name} ({vid}): {reason}")

    for path, raw, vid, old in episodes:
        item = videos.get(vid)
        if item is None:
            skip(path.name, vid, "not returned by YouTube")
            continue
        status = item.get("status") if isinstance(item.get("status"), dict) else {}
        if status.get("privacyStatus") != "public":
            skip(path.name, vid, f"not public ({status.get('privacyStatus') or 'unknown'})")
            continue
        snippet = item.get("snippet") if isinstance(item.get("snippet"), dict) else {}
        new = snippet.get("title")
        if not isinstance(new, str) or not new.strip():
            skip(path.name, vid, "blank title")
            continue
        if new == old:
            unchanged += 1
            continue
        try:
            updated = replace_title(raw, old, new)
        except ValueError as exc:
            print(f"error: {path.name}: {exc}", file=sys.stderr)
            return 1
        if args.dry_run:
            print(f"would change {path.name}: {old!r} -> {new!r}")
        else:
            path.write_bytes(updated.encode("utf-8"))
            print(f"changed {path.name}: {old!r} -> {new!r}")
        changed += 1

    prefix = "dry-run: " if args.dry_run else ""
    summary = f"{prefix}changed {changed}, unchanged {unchanged}, skipped {skipped}"
    if reasons:
        summary += " (" + ", ".join(f"{k}: {v}" for k, v in sorted(reasons.items())) + ")"
    print(summary)
    return 0


if __name__ == "__main__":
    sys.exit(main())
