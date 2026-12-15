#!/usr/bin/env python3
"""Refresh admin/data/period-range-totals.json: Instagram views/likes by date range.

Uses Instagram insights total_value over UTC-day ranges for Day, Week, Month, and
All time (Nov 20 through today). Dashboard period dates are selected in America/Denver,
then requested using midnight-UTC boundaries. Uses the existing Page token and IG
account id. Never prints tokens. On any failure the previous file is kept unchanged.
"""
from __future__ import annotations

import datetime as dt
import json
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from zoneinfo import ZoneInfo

DENVER = ZoneInfo("America/Denver")
IG_START = dt.date(2026, 11, 20)
OUT = Path(__file__).resolve().parent.parent / "data" / "period-range-totals.json"


def main() -> int:
    sys.path.insert(0, "/workspace/unseen-faultlines/automation")
    try:
        import uf_fb_post as FB  # type: ignore
        import uf_ig_post as IG  # type: ignore
        token = FB.require_page_token()
        ig_id = str(IG.load_account().get("ig_user_id") or "").strip()
    except Exception as e:
        print(f"IG range totals skipped ({e.__class__.__name__}); kept previous file.", file=sys.stderr)
        return 0
    if not token or not ig_id:
        print("IG range totals skipped (missing token or account); kept previous file.", file=sys.stderr)
        return 0

    def ts(d: dt.date) -> str:
        return str(int(dt.datetime(d.year, d.month, d.day, tzinfo=dt.timezone.utc).timestamp()))

    def total(metric: str, start: dt.date, end_excl: dt.date):
        q = urllib.parse.urlencode({
            "metric": metric, "period": "day", "metric_type": "total_value",
            "since": ts(start), "until": ts(end_excl), "access_token": token,
        })
        url = f"https://graph.facebook.com/v21.0/{urllib.parse.quote(ig_id)}/insights?{q}"
        with urllib.request.urlopen(url, timeout=30) as r:
            data = json.load(r)
        items = data.get("data") or []
        if not items:
            return None
        v = (items[0].get("total_value") or {}).get("value")
        return int(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else None

    today = dt.datetime.now(DENVER).date()
    tomorrow = today + dt.timedelta(days=1)
    windows = {
        "day": today,
        "week": max(today - dt.timedelta(days=6), IG_START),
        "month": max(today.replace(day=1), IG_START),
        "all": IG_START,
    }
    out = {"instagram": {}}
    try:
        for name, start in windows.items():
            out["instagram"][name] = {
                "views": total("views", start, tomorrow),
                "likes": total("likes", start, tomorrow),
                "start": start.isoformat(),
                "end": today.isoformat(),
            }
    except urllib.error.HTTPError as e:
        print(f"IG range totals failed (HTTP {e.code}); kept previous file.", file=sys.stderr)
        return 0
    except Exception as e:
        print(f"IG range totals failed ({e.__class__.__name__}); kept previous file.", file=sys.stderr)
        return 0
    out["fetchedAt"] = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
    out["source"] = "Instagram insights total_value for the date range (UTC days)"
    OUT.parent.mkdir(parents=True, exist_ok=True)
    tmp = OUT.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8")
    tmp.replace(OUT)
    print("IG range totals updated:", json.dumps({k: {m: v[m] for m in ("views", "likes")} for k, v in out["instagram"].items()}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
