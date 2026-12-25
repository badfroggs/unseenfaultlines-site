#!/usr/bin/env python3
"""Build web/data/marketing.json for the admin Marketing page.

Reads data/marketing-changes.json (seeded by the AI team) and enriches each change with
real YouTube stats from the analytics folder (yt-page-data.json, yt-history.json).
Never invents numbers: anything not reached yet or not recorded stays null and the page
shows "No data". Read-only on the source files; writes only the output file.
"""
import argparse
import copy
import json
import os
import sys
from datetime import date, datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
ADMIN = os.path.dirname(HERE)
CHECKPOINTS = [("48h", 2), ("7d", 7), ("14d", 14), ("30d", 30)]
# Nearest snapshot must be within this many days of the checkpoint date, otherwise "No data".
MAX_SNAPSHOT_GAP_DAYS = 2
STAT_KEYS = ("views", "likes", "comments")


def load(path, default=None):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError) as e:
        if default is not None:
            print(f"marketing: could not read {path}: {e}", file=sys.stderr)
            return default
        raise


def parse_day(s):
    try:
        return datetime.strptime(str(s)[:10], "%Y-%m-%d").date()
    except (TypeError, ValueError):
        return None


def stats_of(entry):
    if not isinstance(entry, dict):
        return None
    # Private/scheduled uploads report 0 views; that is not a real public count.
    if str(entry.get("privacy", "public")).lower() != "public":
        return None
    out = {k: entry.get(k) for k in STAT_KEYS}
    return out if any(v is not None for v in out.values()) else None


def deltas(stats, baseline):
    if not stats or not baseline:
        return None
    out = {}
    for k in STAT_KEYS:
        a, b = stats.get(k), baseline.get(k)
        out[k] = (a - b) if isinstance(a, (int, float)) and isinstance(b, (int, float)) else None
    return out


def history_snapshots(history):
    snaps = []
    for s in (history or {}).get("snapshots", []) or []:
        d = parse_day(s.get("date"))
        if d and isinstance(s.get("videos"), dict):
            snaps.append((d, s))
    snaps.sort(key=lambda x: x[0])
    return snaps


def snapshot_for(snaps, vid, target):
    """Nearest real snapshot on or after target that contains vid, within the allowed gap."""
    best = None
    for d, s in snaps:
        if vid not in s["videos"]:
            continue
        gap = abs((d - target).days)
        if gap > MAX_SNAPSHOT_GAP_DAYS:
            continue
        # prefer on/after the target date, then closest
        key = (0 if d >= target else 1, gap)
        if best is None or key < best[0]:
            best = (key, d, s)
    if not best:
        return None, None
    return best[1], stats_of(best[2]["videos"].get(vid))


def baseline_from_history(snaps, vid, day):
    """Latest snapshot on or before day that contains vid."""
    found = None
    for d, s in snaps:
        if d <= day and vid in s["videos"]:
            st = stats_of(s["videos"][vid])
            if st:
                found = (d, st)
    return found


def fmt_format(ch):
    if str(ch.get("video_id", "")).upper().endswith("_BATCH"):
        return "batch"
    vt = str(ch.get("video_type", "")).lower()
    return "short" if vt.startswith("short") else "episode"


def enrich(src, page, history, today):
    out = copy.deepcopy(src)
    videos = {v.get("id"): v for v in (page or {}).get("videos", []) or [] if isinstance(v, dict)}
    snaps = history_snapshots(history)
    changes = []
    for ch in out.get("changes", []) or []:
        if not isinstance(ch, dict):
            continue
        vid = ch.get("video_id")
        status = str(ch.get("status", "")).lower()
        found = vid in videos
        ch["format"] = fmt_format(ch)
        ch["video_found"] = found
        ch["current_stats"] = stats_of(videos.get(vid)) if found else None
        ch.setdefault("baseline_stats", None)
        ch["baseline_source"] = "recorded" if stats_of(ch.get("baseline_stats")) or (
            isinstance(ch.get("baseline_stats"), dict) and any(ch["baseline_stats"].get(k) == 0 for k in STAT_KEYS)
        ) else None

        day = parse_day(ch.get("date"))
        if ch["baseline_source"] is None and found and day and status in ("live", "evaluated"):
            b = baseline_from_history(snaps, vid, day)
            if b:
                ch["baseline_stats"] = b[1]
                ch["baseline_source"] = f"yt-history {b[0].isoformat()}"

        cps = ch.get("checkpoints") if isinstance(ch.get("checkpoints"), dict) else {}
        meta = {}
        for key, days in CHECKPOINTS:
            existing = cps.get(key)
            if existing:
                meta[key] = {"source": "recorded"}
                continue
            cps[key] = None
            if status not in ("live", "evaluated") or not found or not day:
                meta[key] = {"source": None, "reason": "not yet" if status == "planned" else "no video stats"}
                continue
            target = day + timedelta(days=days)
            if today < target:
                meta[key] = {"source": None, "reason": "not yet", "due": target.isoformat()}
                continue
            snap_day, st = snapshot_for(snaps, vid, target)
            if st is None and target == today:
                st, snap_day = ch["current_stats"], today
            if st is None:
                meta[key] = {"source": None, "reason": "no snapshot", "due": target.isoformat()}
                continue
            cps[key] = dict(st, date=snap_day.isoformat(), delta=deltas(st, ch.get("baseline_stats")))
            meta[key] = {"source": f"snapshot {snap_day.isoformat()}"}
        ch["checkpoints"] = cps
        ch["checkpoint_meta"] = meta
        changes.append(ch)
    out["changes"] = changes
    out["video_groups"] = build_groups(changes, page, history, today)
    out["type_summary"] = build_type_summary(changes)
    out["generated_at"] = datetime.now().astimezone().isoformat(timespec="seconds")
    out["stats_as_of"] = (page or {}).get("updated")
    return out


# ---------------------------------------------------------------------------
# Per-video side-by-side analysis and per-type summary
# ---------------------------------------------------------------------------
TYPE_ORDER = ["title", "thumbnail", "description", "shorts_funnel"]


def type_key(t):
    k = str(t or "").strip().lower().replace("-", "_").replace(" ", "_")
    if k in ("thumbnail_test", "thumbnails"):
        return "thumbnail"
    return k


def parse_ts(s):
    """Parse an ISO timestamp (Z or offset) or a plain date into an aware UTC datetime."""
    if not s:
        return None
    txt = str(s).strip()
    try:
        if len(txt) == 10:
            d = datetime.strptime(txt, "%Y-%m-%d")
            return d.replace(tzinfo=timezone.utc)
        dt = datetime.fromisoformat(txt.replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def timeline(snaps, vid):
    """Real public snapshots for one video: list of (taken_at, views) sorted by time."""
    pts = []
    for d, s in snaps:
        if vid not in s["videos"]:
            continue
        st = stats_of(s["videos"][vid])
        if not st or not isinstance(st.get("views"), (int, float)):
            continue
        t = parse_ts(s.get("taken_at")) or parse_ts(d.isoformat())
        pts.append((t, st["views"]))
    pts.sort(key=lambda x: x[0])
    return pts


def views_at(points, t, published):
    """Views at time t from real data: 0 at publish time, else the latest snapshot at or before t."""
    if t is None:
        return None, None
    if published and t <= published:
        return 0, published
    best = None
    for pt, v in points:
        if pt <= t:
            best = (pt, v)
    if best is None and published:
        return 0, published
    return (best[1], best[0]) if best else (None, None)


def window_metrics(points, start, end, published):
    v0, t0 = views_at(points, start, published)
    v1, t1 = views_at(points, end, published)
    if v0 is None or v1 is None or t0 is None or t1 is None:
        return None
    days = (t1 - t0).total_seconds() / 86400.0
    if days <= 0.5:  # less than half a day of real measurement: not meaningful
        return None
    gained = v1 - v0
    return {
        "views_gained": gained,
        "days": round(days, 2),
        "views_per_day": round(gained / days, 2),
        "from": t0.isoformat(),
        "to": t1.isoformat(),
    }


def pct_lift(vpd, base_vpd):
    if not isinstance(vpd, (int, float)) or not isinstance(base_vpd, (int, float)) or base_vpd <= 0:
        return None
    return round((vpd - base_vpd) / base_vpd * 100.0, 1)


def build_groups(changes, page, history, today):
    videos = {v.get("id"): v for v in (page or {}).get("videos", []) or [] if isinstance(v, dict)}
    meta = (history or {}).get("videos_meta", {}) or {}
    snaps = history_snapshots(history)
    taken = {}
    for d, s in snaps:
        t = parse_ts(s.get("taken_at"))
        if t:
            taken[d] = t
    latest_day = max(taken) if taken else today
    latest_ts = taken.get(latest_day)

    order, groups = [], {}
    for ch in changes:
        vid = ch.get("video_id") or "unknown"
        if vid not in groups:
            groups[vid] = []
            order.append(vid)
        groups[vid].append(ch)

    out = []
    for vid in order:
        chs = sorted(groups[vid], key=lambda c: (str(c.get("date") or ""), str(c.get("id") or "")))
        is_batch = str(vid).upper().endswith("_BATCH")
        m = meta.get(vid) or {}
        pv = videos.get(vid) or {}
        privacy = str(m.get("privacy") or ("public" if vid in videos else "unknown")).lower()
        published_raw = m.get("publishAt") if privacy != "public" and m.get("publishAt") else (m.get("published") or pv.get("pub"))
        published = parse_ts(published_raw)
        points = [] if is_batch else timeline(snaps, vid)

        live = [c for c in chs if str(c.get("status", "")).lower() in ("live", "evaluated")]
        first_live = parse_ts(live[0].get("date")) if live else None
        # Original window: publish -> first live change (or latest snapshot if none yet)
        orig_end = first_live if first_live else latest_ts
        orig_metrics = None
        orig_reason = None
        if is_batch:
            orig_reason = "batch"
        elif privacy != "public" or not published:
            orig_reason = "not public yet" if privacy != "public" else "no publish date"
        else:
            orig_metrics = window_metrics(points, published, orig_end, published)
            if orig_metrics is None:
                orig_reason = "too early"

        override = None
        for c in chs:
            if isinstance(c.get("original"), dict):
                override = c["original"]
                break
        first = chs[0]
        original = {
            "date": (override or {}).get("date") or (published.isoformat() if published else None),
            "title": (override or {}).get("title") or m.get("title") or pv.get("title") or first.get("video_title"),
            "before": (override or {}).get("before") or first.get("before"),
            "metrics": orig_metrics,
            "reason": orig_reason,
            "window_end": orig_end.isoformat() if orig_end and orig_metrics else None,
        }
        if override and isinstance(override.get("views_per_day"), (int, float)):
            original["metrics"] = {
                "views_per_day": override.get("views_per_day"),
                "views_gained": override.get("views_gained"),
                "days": override.get("days"),
            }
            original["reason"] = None
        base_vpd = (original["metrics"] or {}).get("views_per_day")

        cols = []
        for i, c in enumerate(chs):
            status = str(c.get("status", "")).lower()
            col = {"id": c.get("id"), "index": i + 1, "date": c.get("date"), "change_type": c.get("change_type"),
                   "type_key": type_key(c.get("change_type")), "status": status, "after": c.get("after"),
                   "metrics": None, "lift_pct": None, "reason": None}
            if status not in ("live", "evaluated"):
                col["reason"] = "planned"
            elif is_batch or not points:
                col["reason"] = "no video stats"
            else:
                start = parse_ts(c.get("date"))
                nxt = None
                for c2 in live:
                    t2 = parse_ts(c2.get("date"))
                    if t2 and start and t2 > start:
                        nxt = t2
                        break
                end = nxt or latest_ts
                wm = window_metrics(points, start, end, published)
                if wm is None:
                    col["reason"] = "not yet"
                else:
                    col["metrics"] = wm
                    col["lift_pct"] = pct_lift(wm["views_per_day"], base_vpd)
                    if col["lift_pct"] is None:
                        col["reason"] = "no original baseline" if not base_vpd else None
            c["window"] = {"metrics": col["metrics"], "lift_pct": col["lift_pct"], "reason": col["reason"]}
            cols.append(col)

        def pick(key):
            for c in chs:
                if c.get(key) is not None:
                    return c.get(key)
            return None
        code = pick("code")
        if code is None and is_batch:
            code = "BATCH"
        out.append({
            "video_id": vid,
            "code": code,
            "episode_number": pick("episode_number"),
            "short_number": pick("short_number"),
            "video_title": first.get("video_title") or m.get("title") or pv.get("title"),
            "format": fmt_format(first),
            "is_batch": is_batch,
            "privacy": privacy,
            "published": published.isoformat() if published else None,
            "original": original,
            "changes": cols,
        })
    out.sort(key=group_sort_key)
    return out


def _num(v):
    try:
        return int(v) if v is not None and str(v).strip() != "" else None
    except (TypeError, ValueError):
        return None


def group_sort_key(g):
    """Newest episode first; Shorts right under their episode by short_number; BATCH/unnumbered last."""
    ep = _num(g.get("episode_number"))
    sh = _num(g.get("short_number"))
    code = str(g.get("code") or "").upper()
    if g.get("is_batch") or code == "BATCH" or ep is None:
        return (1, 0, 0, 0, str(g.get("video_title") or ""))
    is_short = sh is not None or g.get("format") == "short"
    return (0, -ep, 1 if is_short else 0, sh if sh is not None else 0, str(g.get("video_title") or ""))


def build_type_summary(changes):
    summary = []
    keys = TYPE_ORDER + sorted({type_key(c.get("change_type")) for c in changes} - set(TYPE_ORDER))
    for k in keys:
        items = [c for c in changes if type_key(c.get("change_type")) == k]
        counts = {"planned": 0, "live": 0, "evaluated": 0}
        lifts = []
        for c in items:
            st = str(c.get("status", "")).lower()
            if st in counts:
                counts[st] += 1
            lift = (c.get("window") or {}).get("lift_pct")
            if st in ("live", "evaluated") and isinstance(lift, (int, float)):
                lifts.append(lift)
        summary.append({
            "type": k,
            "total": len(items),
            "counts": counts,
            "measured": len(lifts),
            "avg_lift_pct": round(sum(lifts) / len(lifts), 1) if lifts else None,
        })
    return summary


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--changes", default=os.path.join(ADMIN, "data", "marketing-changes.json"))
    ap.add_argument("--analytics", default=os.environ.get("UF_ANALYTICS", "/workspace/unseen-faultlines/analytics"))
    ap.add_argument("--out", default=os.path.join(ADMIN, "web", "data", "marketing.json"))
    ap.add_argument("--today", help="override today's date (YYYY-MM-DD), for testing")
    a = ap.parse_args()
    src = load(a.changes)
    page = load(os.path.join(a.analytics, "yt-page-data.json"), {})
    history = load(os.path.join(a.analytics, "yt-history.json"), {})
    today = parse_day(a.today) if a.today else date.today()
    out = enrich(src, page, history, today)
    os.makedirs(os.path.dirname(a.out), exist_ok=True)
    tmp = a.out + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=2, ensure_ascii=False)
        f.write("\n")
    os.replace(tmp, a.out)
    print(f"marketing: wrote {a.out} ({len(out['changes'])} changes)")


if __name__ == "__main__":
    main()
