#!/usr/bin/env python3
"""Write src/data/shorts.json: each public episode's PUBLIC YouTube Shorts.

Source of truth: the automation's yt-live.json (YouTube's own privacy status).
A Short belongs to the episode whose key it shares: "<base>-short-N" -> "<base>-main".
Only Shorts YouTube reports as public are written. Scheduled, held, private or
missing Shorts are left out, and so are Shorts of episodes the site does not show.

Usage: python3 scripts/sync-shorts.py [path/to/yt-live.json]
"""
import glob, json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
YT = sys.argv[1] if len(sys.argv) > 1 else "/workspace/unseen-faultlines/automation/state/yt-live.json"
# Held Shorts that must never appear, even if a status file is wrong.
NEVER = {"pcmaFpAY9EM", "J0HDFZXINGc", "JSakrBC54_0"}

videos = json.load(open(YT, encoding="utf-8"))["videos"]
episodes = {}
for f in glob.glob(os.path.join(ROOT, "src/content/episodes/*.json")):
    e = json.load(open(f, encoding="utf-8"))
    if e.get("privacy") == "public":
        episodes[e["key"]] = e

out = {}
for v in videos:
    m = re.match(r"^(.*)-short-(\d+)$", v.get("key", ""))
    if not m or v.get("kind") != "short":
        continue
    parent = m.group(1) + "-main"
    if parent not in episodes:
        continue
    if v.get("status") != "public" or v.get("privacyStatus") != "public" or v["video_id"] in NEVER:
        continue
    title = re.sub(r"\s*#shorts\s*$", "", v.get("title") or "", flags=re.I).strip()
    out.setdefault(parent, []).append({
        "id": v["video_id"],
        "title": title,
        "published_at": v.get("publishedAt"),
        "n": int(m.group(2)),
    })
for k in out:
    out[k].sort(key=lambda s: (s["published_at"] or "", s["n"]))
    for s in out[k]:
        del s["n"]

dest = os.path.join(ROOT, "src/data/shorts.json")
with open(dest, "w", encoding="utf-8") as fh:
    json.dump(dict(sorted(out.items())), fh, indent=2, ensure_ascii=False)
    fh.write("\n")
print("wrote", dest, sum(len(v) for v in out.values()), "public Shorts across", len(out), "episodes")
