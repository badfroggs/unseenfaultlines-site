#!/usr/bin/env python3
"""One-time migration: old site/data/episodes.json -> src/content/episodes/<slug>.json (one file per episode).
Usage: python3 scripts/migrate_episodes.py /path/to/site/data/episodes.json"""
import json, sys
from pathlib import Path
src = Path(sys.argv[1]); out = Path(__file__).resolve().parent.parent / "src" / "content" / "episodes"
out.mkdir(parents=True, exist_ok=True)
for old in out.glob("*.json"): old.unlink()
eps = json.load(open(src))["episodes"]
for key, e in eps.items():
    if e.get("privacy") != "public": print("held (not public):", e["slug"]); continue
    e = dict(e); e["key"] = key
    (out / f"{e['slug']}.json").write_text(json.dumps(e, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print("wrote", e["slug"], e["privacy"])
