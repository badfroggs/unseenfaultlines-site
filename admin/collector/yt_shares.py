#!/usr/bin/env python3
"""Refresh admin/data/yt-shares.json: YouTube channel shares since Nov 20, 2026 (YouTube Analytics).

Used for Total shares and reposts and the YouTube card "Shares (since Nov 20)".
Never prints tokens. On any failure the previous file is kept unchanged.
"""
from __future__ import annotations

import datetime as dt
import json
import sys
from pathlib import Path
from zoneinfo import ZoneInfo

DATA_START = "2026-11-20"
OUT = Path(__file__).resolve().parent.parent / "data" / "yt-shares.json"


def main() -> int:
    sys.path.insert(0, "/workspace/unseen-faultlines/automation")
    try:
        import analytics_auth as A  # type: ignore
        ya = A._ya_client(A.get_credentials(interactive=False))
        today = dt.datetime.now(ZoneInfo("America/Denver")).date().isoformat()
        resp = ya.reports().query(ids="channel==MINE", startDate=DATA_START, endDate=today, metrics="shares").execute()
        rows = resp.get("rows") or []
        shares = int(rows[0][0]) if rows and rows[0] else None
    except Exception as e:
        print(f"YouTube shares skipped ({e.__class__.__name__}); kept previous file.", file=sys.stderr)
        return 0
    if shares is None:
        print("YouTube shares: no rows returned; kept previous file.", file=sys.stderr)
        return 0
    out = {"shares": shares, "start": DATA_START, "end": today,
           "source": "YouTube Analytics reports.query metrics=shares, channel total",
           "fetchedAt": dt.datetime.now(ZoneInfo("America/Denver")).isoformat(timespec="minutes")}
    tmp = OUT.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8")
    tmp.replace(OUT)
    print("YouTube shares updated:", shares)
    return 0


if __name__ == "__main__":
    sys.exit(main())
