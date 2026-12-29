#!/usr/bin/env python3
"""Add public YouTube Shorts to existing public episode pages.

Uses only the channel's public RSS feeds; no API key is needed.
Existing Shorts are never removed or rewritten by this script.
Public Shorts that cannot yet be matched are retained for a later run.
"""
import datetime as dt
import glob
import json
import os
import re
import sys
import time
import urllib.request
import xml.etree.ElementTree as ET
from urllib.parse import urlsplit, parse_qs

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHANNEL = "UCbYCaF60kZNJIZ0horv_VGQ"
FEEDS = [
    "https://www.youtube.com/feeds/videos.xml?channel_id=" + CHANNEL,
    "https://www.youtube.com/feeds/videos.xml?playlist_id=UUSH" + CHANNEL[2:],
]
NEVER = {"pcmaFpAY9EM", "J0HDFZXINGc", "JSakrBC54_0"}
NS = {
    "a": "http://www.w3.org/2005/Atom",
    "yt": "http://www.youtube.com/xml/schemas/2015",
    "m": "http://search.yahoo.com/mrss/",
}
DEST = os.path.join(ROOT, "src/data/shorts.json")
PENDING = os.path.join(ROOT, "src/data/shorts-pending.json")


def fetch(url):
    last = None
    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "UnseenFaultlines-site-sync/1.0"})
            with urllib.request.urlopen(req, timeout=30) as r:
                return r.read()
        except Exception as e:
            last = e
            if attempt < 2:
                time.sleep(3)
    raise RuntimeError(f"Could not read {url}: {last}")


def parse_feed(raw, shorts_only=False):
    root = ET.fromstring(raw)
    entries = root.findall("a:entry", NS)
    if not entries:
        raise RuntimeError("YouTube feed returned no entries; leaving existing data unchanged.")
    out = []
    for e in entries:
        channel = e.findtext("yt:channelId", namespaces=NS)
        if channel != CHANNEL:
            raise RuntimeError(f"Unexpected YouTube channel: {channel}")
        vid = e.findtext("yt:videoId", namespaces=NS) or ""
        if not re.fullmatch(r"[A-Za-z0-9_-]{11}", vid):
            raise RuntimeError("YouTube feed contained an invalid video ID.")
        links = [l.get("href", "") for l in e.findall("a:link", NS)]
        if not shorts_only and not any(urlsplit(l).path.startswith("/shorts/") for l in links):
            continue
        title = re.sub(r"\s*#shorts\s*$", "", e.findtext("a:title", namespaces=NS) or "", flags=re.I).strip()
        published = e.findtext("a:published", namespaces=NS)
        if not title or not published:
            raise RuntimeError(f"Missing title or publication date for {vid}.")
        published = dt.datetime.fromisoformat(published.replace("Z", "+00:00")).astimezone(dt.timezone.utc).isoformat()
        desc = e.findtext("m:group/m:description", namespaces=NS) or ""
        out.append({"id": vid, "title": title, "published_at": published, "description": desc})
    return out


def matches(text, episodes):
    by_video = {e["video_id"]: e for e in episodes if e.get("video_id")}
    by_slug = {e["slug"]: e for e in episodes if e.get("slug")}
    found = set()
    for raw in re.findall(r"https?://[^\s<>\"']+", text):
        u = urlsplit(raw.rstrip(").,;"))
        host = (u.hostname or "").lower()
        vid = None
        if host == "youtu.be":
            vid = u.path.strip("/").split("/")[0]
        elif host in ("youtube.com", "www.youtube.com", "m.youtube.com") and u.path == "/watch":
            vid = parse_qs(u.query).get("v", [None])[0]
        if vid in by_video:
            found.add(by_video[vid]["key"])
        if host in ("unseenfaultlines.com", "www.unseenfaultlines.com"):
            m = re.fullmatch(r"/episodes/([^/]+)/?", u.path)
            if m and m.group(1) in by_slug:
                found.add(by_slug[m.group(1)]["key"])
    return found


def parent_for(desc, episodes):
    desc = desc.split("SOURCES CITED", 1)[0]
    lines = [line for line in desc.splitlines() if re.search(r"\bfull episode\b", line, re.I)]
    found = matches("\n".join(lines), episodes)
    if not found:
        found = matches(desc, episodes)
    return next(iter(found)) if len(found) == 1 else None


def read_json(path, default=None):
    if default is not None and not os.path.exists(path):
        return default
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def write_json(path, data):
    content = json.dumps(data, indent=2, ensure_ascii=False) + "\n"
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            if f.read() == content:
                return
    with open(path, "w", encoding="utf-8") as f:
        f.write(content)


def main():
    # Fetch and parse every feed before changing any file.
    current = {}
    for i, url in enumerate(FEEDS):
        for item in parse_feed(fetch(url), shorts_only=(i == 1)):
            current[item["id"]] = item

    episodes = []
    for path in glob.glob(os.path.join(ROOT, "src/content/episodes/*.json")):
        e = read_json(path)
        if e.get("privacy") == "public":
            episodes.append(e)
    if not episodes:
        raise RuntimeError("No public episodes found; leaving existing data unchanged.")

    shorts = read_json(DEST)
    pending = read_json(PENDING, {})
    known = {s["id"] for items in shorts.values() for s in items}
    candidates = {k: v for k, v in pending.items()}
    candidates.update(current)
    remaining = {}

    for vid, item in candidates.items():
        if vid in known or vid in NEVER:
            continue
        parent = parent_for(item["description"], episodes)
        if not parent:
            remaining[vid] = item
            print(f"::warning::Public Short {vid} could not be matched to one public episode. Retained for retry.")
            continue
        # A retained Short may have become private since it left the feed.
        if vid not in current:
            try:
                raw = fetch("https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=" + vid + "&format=json")
                info = json.loads(raw)
                if info.get("author_name", "").lower() != "unseen faultlines":
                    raise RuntimeError("Unexpected author")
            except Exception as e:
                remaining[vid] = item
                print(f"::warning::Retained Short {vid} is unavailable: {e}")
                continue
        shorts.setdefault(parent, []).append({k: item[k] for k in ("id", "title", "published_at")})
        shorts[parent].sort(key=lambda s: s.get("published_at") or "")
        known.add(vid)
        print(f"Added {vid} to {parent}")

    write_json(DEST, dict(sorted(shorts.items())))
    if remaining or os.path.exists(PENDING):
        write_json(PENDING, dict(sorted(remaining.items())))
    return 0


if __name__ == "__main__":
    sys.exit(main())
