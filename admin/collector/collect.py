#!/usr/bin/env python3
"""Build data/stats.json for the Unseen Faultlines admin dashboard.

Stdlib only. Never prints or writes any token or email address.
"""
from __future__ import annotations

import argparse
import csv
import json
import re
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

DENVER = ZoneInfo("America/Denver")
TODAY = datetime.now(DENVER).date().isoformat()  # America/Denver date
BSKY_ACTOR = "unseenfaultlines.com"
BSKY_PROFILE = "https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=" + BSKY_ACTOR
BSKY_FEED = "https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=" + BSKY_ACTOR + "&limit=50"
FB_PAGE_ID = "1472921539235790"
FB_TOKEN_PATH = "/workspace/unseen-faultlines/automation/secrets/fb_page_token"
FB_LIVE_REF: dict = {}


def load_json(path: Path):
    with path.open("r", encoding="utf-8") as f:
        return json.load(f)


PLATFORM_CSV_BAD_NOTE = re.compile(r"failed|\[not ok\]|no video list was captured|not signed in", re.I)
TIKTOK_HANDLE = "@unseen.faultlines"
TIKTOK_URL = "https://www.tiktok.com/@unseen.faultlines"
RUMBLE_HANDLE = "UnseenFaultlines"
RUMBLE_URL = "https://rumble.com/c/UnseenFaultlines"


def _pc_num(v):
    if v is None:
        return None
    s = str(v).strip()
    if s == "":
        return None
    try:
        n = int(s)
        return n
    except Exception:
        try:
            n = float(s)
            return n if n.is_integer() is False else int(n)
        except Exception:
            return None


def _pc_clean_title(title: str) -> str:
    t = (title or "").replace("\r", " ").replace("\n", " ")
    t = re.sub(r"\s+", " ", t).strip()
    # strip from first #hashtag onward (titles sometimes end with hashtag block)
    cut = re.search(r"\s+#", t)
    if cut:
        t = t[:cut.start()].rstrip()
    return t


def _pc_note_time(collected_at: str) -> str:
    # e.g. "2026-12-14 22:58 MST" -> "Dec 14, 10:58 PM MT"
    s = (collected_at or "").strip()
    m = re.match(r"(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})", s)
    if not m:
        return "the latest daily TikTok/Rumble stats file"
    y, mo, d, hh, mm = [int(x) for x in m.groups()]
    dt = datetime(y, mo, d, hh, mm, tzinfo=timezone(timedelta(hours=-7)))
    month_day = dt.strftime("%b ") + str(dt.day)
    hour = dt.strftime("%I").lstrip("0") or "12"
    return f"{month_day}, {hour}:{dt.strftime('%M')} {dt.strftime('%p')} MT"


def load_platform_csv(analytics_dir: Path):
    """Return (latest_run_per_platform, day_snapshots, top_videos).
    latest_run_per_platform[platform] = {"collected_at", "account": row|None, "videos":[rows...]}
    day_snapshots = [{"date","tiktok":{followers,views},"rumble":{...}}] (good runs only)
    top_videos = {"tiktok":[...], "rumble":[...]} for latest good run
    """
    path = analytics_dir / "platform-stats.csv"
    if not path.exists():
        return {}, [], {"tiktok": [], "rumble": []}
    rows = []
    with path.open("r", encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            rows.append(row)

    # group by (collected_at, platform)
    runs = {}
    for r in rows:
        plat = (r.get("platform") or "").strip().lower()
        if plat not in ("tiktok", "rumble"):
            continue
        key = ((r.get("collected_at") or "").strip(), plat)
        runs.setdefault(key, {"collected_at": key[0], "platform": plat, "account": None, "videos": [], "date": (r.get("date") or "").strip()})
        scope = (r.get("scope") or "").strip().lower()
        if scope == "account":
            runs[key]["account"] = r
        elif scope == "video":
            runs[key]["videos"].append(r)

    def run_is_good(run):
        acct = run.get("account") or {}
        note = (acct.get("note") or "")
        if PLATFORM_CSV_BAD_NOTE.search(note):
            return False
        # keep run if it has an account row or at least one video row with a real view value (including 0)
        if acct:
            return True
        return any((v.get("views") or "").strip() != "" for v in run.get("videos") or [])

    good_runs = [r for r in runs.values() if run_is_good(r)]

    # latest good run per platform overall
    latest = {}
    for r in good_runs:
        p = r["platform"]
        if p not in latest or (r["collected_at"] or "") > (latest[p]["collected_at"] or ""):
            latest[p] = r

    # per day per platform use latest good run of that day
    by_day_plat = {}
    for r in good_runs:
        day = r.get("date") or (r["collected_at"] or "")[:10]
        if not day:
            continue
        k = (day, r["platform"])
        if k not in by_day_plat or (r["collected_at"] or "") > (by_day_plat[k]["collected_at"] or ""):
            by_day_plat[k] = r

    day_snapshots = []
    days = sorted({d for (d, _p) in by_day_plat.keys()})
    for day in days:
        snap = {"date": day}
        for plat in ("tiktok", "rumble"):
            run = by_day_plat.get((day, plat))
            if not run:
                continue
            acct = run.get("account") or {}
            followers = _pc_num(acct.get("followers"))
            # sum video views in this run; ignore blank views (real 0 kept)
            views_total = 0
            saw_view = False
            for v in run.get("videos") or []:
                vv = _pc_num(v.get("views"))
                if vv is None:
                    # blank means unknown; skip (but real 0 is kept)
                    if (v.get("views") or "").strip() != "":
                        pass
                    continue
                saw_view = True
                views_total += int(vv)
            item = {}
            if followers is not None:
                item["followers"] = int(followers)
            if saw_view:
                item["views"] = int(views_total)
            if item:
                snap[plat] = item
        if snap.get("tiktok") or snap.get("rumble"):
            day_snapshots.append(snap)

    top_videos = {"tiktok": [], "rumble": []}
    for plat in ("tiktok", "rumble"):
        run = latest.get(plat)
        if not run:
            continue
        vids = []
        for v in run.get("videos") or []:
            views = _pc_num(v.get("views"))
            # drop video rows with blank views (real 0 kept)
            if views is None and (v.get("views") or "").strip() == "":
                continue
            kind_raw = (v.get("kind") or "").strip().lower()
            kind = "Short" if kind_raw == "short" else ("Episode" if kind_raw in ("video", "episode") else (kind_raw.capitalize() if kind_raw else "Video"))
            likes = _pc_num(v.get("likes"))
            comments = _pc_num(v.get("comments"))
            vids.append({
                "title": _pc_clean_title(v.get("title") or ""),
                "url": (v.get("url") or "").strip() or None,
                "kind": kind,
                "published": (v.get("published") or "").strip() or None,
                "views": int(views) if views is not None else None,
                "likes": int(likes) if likes is not None else None,
                "comments": int(comments) if comments is not None else None,
            })
        vids.sort(key=lambda x: (-(x.get("views") or 0), x.get("published") or ""))
        top_videos[plat] = vids

    return latest, day_snapshots, top_videos


def safe_load(path: Path, label: str):
    try:
        return load_json(path), None
    except FileNotFoundError:
        return None, f"{label} not found."
    except Exception as e:
        return None, f"{label} could not be read: {e.__class__.__name__}."


def fetch_json(url: str, timeout: int = 20):
    req = urllib.request.Request(url, headers={"User-Agent": "uf-admin-collector/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def redact_url_secret(text: str) -> str:
    if not text:
        return text
    import re
    return re.sub(r"(access_token=)[^&\s]+", r"\1REDACTED", str(text))


def _load_fb_page_token() -> str | None:
    try:
        if os.path.exists(FB_TOKEN_PATH):
            with open(FB_TOKEN_PATH, "r", encoding="utf-8") as f:
                tok = f.read().strip()
            return tok or None
    except Exception:
        pass
    return None


def _fb_end_time_to_day(end_time: str) -> str | None:
    if not end_time:
        return None
    try:
        s = str(end_time).strip()
        if len(s) >= 5 and (s[-5] in "+-") and s[-3] != ":":
            s = s[:-2] + ":" + s[-2:]
        t = datetime.fromisoformat(s.replace("Z", "+00:00"))
        try:
            from zoneinfo import ZoneInfo as _ZI
            tz = _ZI("America/Los_Angeles")
        except Exception:
            tz = timezone(timedelta(hours=-8))
        local = t.astimezone(tz)
        return (local.date() - timedelta(days=1)).isoformat()
    except Exception:
        return None


def _fb_day_unix_pt(day_str: str) -> int | None:
    try:
        d = datetime.strptime(day_str[:10], "%Y-%m-%d").date()
    except Exception:
        return None
    try:
        from zoneinfo import ZoneInfo as _ZI
        tz = _ZI("America/Los_Angeles")
        start = datetime(d.year, d.month, d.day, 0, 0, 0, tzinfo=tz)
    except Exception:
        start = datetime(d.year, d.month, d.day, 0, 0, 0, tzinfo=timezone(timedelta(hours=-8)))
    return int(start.timestamp())


def load_chart_history(analytics_dir: Path, out_path: Path, history_path: Path | None = None) -> dict:
    candidates = []
    if history_path is not None:
        candidates.append(Path(history_path).parent / "chart-history.json")
    candidates += [
        Path(__file__).resolve().parent.parent / "data" / "chart-history.json",
        analytics_dir / "chart-history.json",
    ]
    for p in candidates:
        try:
            if p.exists():
                data = load_json(p)
                if isinstance(data, dict):
                    return data
        except Exception:
            continue
    return {}


def fb_views_from_chart_history(chart_history: dict) -> tuple[int | None, int | None, str | None]:
    days = (chart_history or {}).get("days") or {}
    items = []
    for day, obj in days.items():
        if not isinstance(obj, dict):
            continue
        fb = obj.get("facebook") or {}
        if isinstance(fb, dict) and isinstance(fb.get("views"), (int, float)) and not isinstance(fb.get("views"), bool):
            try:
                dd = parse_date(day)
            except Exception:
                continue
            items.append((dd, int(fb["views"])))
    if not items:
        return None, None, None
    items.sort()
    total = sum(v for _, v in items)
    last28 = sum(v for _, v in items[-28:])
    last_day = items[-1][0].isoformat()
    return total, last28, last_day


def _fb_graph_get(path: str, params: dict) -> tuple[dict | None, str | None]:
    """GET Graph API. Returns (data, error_text). Error text includes the Graph message, never the token."""
    import time as _time
    token = _load_fb_page_token()
    if not token:
        return None, "Facebook Page token file not found"
    q = dict(params, access_token=token)
    url = f"https://graph.facebook.com/v21.0/{path}?" + urllib.parse.urlencode(q)
    last_err = "unknown error"
    for attempt in range(4):
        try:
            data = fetch_json(url)
            if isinstance(data, dict):
                data.pop("paging", None)
            return data, None
        except urllib.error.HTTPError as e:
            try:
                body = json.loads(e.read().decode("utf-8"))
                err = body.get("error") or {}
                msg = err.get("message") or f"HTTP {e.code}"
                code = err.get("code")
                last_err = redact_url_secret(f"{msg}" + (f" (code {code})" if code is not None else ""))
            except Exception:
                last_err = f"HTTP {e.code}"
            if e.code == 429 and attempt < 3:
                _time.sleep(20 * (attempt + 1))
                continue
            return None, last_err
        except Exception as e:
            return None, redact_url_secret(f"{e.__class__.__name__}: {e}")
    return None, last_err


def fetch_fb_daily() -> tuple[dict, str | None]:
    """Daily Facebook Page insights keyed by Pacific day: views (page_media_view), followers (page_follows)."""
    since = _fb_day_unix_pt("2026-08-01")
    data, err = _fb_graph_get(f"{FB_PAGE_ID}/insights", {
        "metric": "page_media_view,page_follows", "period": "day", "since": str(since)})
    if err:
        return {}, err
    out: dict = {}
    for item in (data or {}).get("data") or []:
        name = item.get("name")
        key = {"page_media_view": "views", "page_follows": "followers"}.get(name)
        if not key:
            continue
        for v in item.get("values") or []:
            day = _fb_end_time_to_day(v.get("end_time"))
            val = v.get("value")
            if day and isinstance(val, (int, float)) and not isinstance(val, bool):
                out.setdefault(day, {})[key] = int(val)
    return out, None


def fetch_fb_breakdown() -> tuple[dict | None, str | None]:
    data, err = _fb_graph_get(f"{FB_PAGE_ID}/insights", {
        "metric": "page_media_view", "period": "days_28", "breakdown": "is_from_followers"})
    if err:
        return None, err
    rows = []
    for item in (data or {}).get("data") or []:
        for v in item.get("values") or []:
            if "is_from_followers" in v and isinstance(v.get("value"), (int, float)):
                rows.append(v)
    if not rows:
        return None, "Facebook returned no follower breakdown values"
    last_end = max(str(v.get("end_time") or "") for v in rows)
    parts = {}
    start_t = None
    for v in rows:
        if str(v.get("end_time") or "") != last_end:
            continue
        label = "From followers" if str(v.get("is_from_followers")) == "1" else "From non-followers"
        parts[label] = int(v["value"])
        start_t = v.get("start_time") or start_t
    final = [{"label": l, "value": parts[l]} for l in ("From followers", "From non-followers") if l in parts]
    if not final:
        return None, "Facebook returned no follower breakdown values"
    out = {"title": "Facebook views by followers", "parts": final, "endDay": _fb_end_time_to_day(last_end)}
    if start_t:
        try:
            st = str(start_t)
            if len(st) >= 5 and st[-5] in "+-" and st[-3] != ":":
                st = st[:-2] + ":" + st[-2:]
            from zoneinfo import ZoneInfo as _ZI
            out["startDay"] = datetime.fromisoformat(st).astimezone(_ZI("America/Los_Angeles")).date().isoformat()
        except Exception:
            pass
    return out, None


def parse_date(s: str):
    # accepts YYYY-MM-DD
    return datetime.strptime(s[:10], "%Y-%m-%d").date()


def fmt_date_label(d) -> str:
    # "Nov 23" style for changeNote
    if isinstance(d, str):
        d = parse_date(d)
    return d.strftime("%b %-d") if os.name != "nt" else d.strftime("%b %#d")


def days_between(a, b) -> int:
    if isinstance(a, str):
        a = parse_date(a)
    if isinstance(b, str):
        b = parse_date(b)
    return abs((b - a).days)


def nearest_at_or_before(snapshots: list[dict], target_date: str, exclude_date: str | None = None):
    """Return snapshot with date <= target_date closest to target_date, else None."""
    t = parse_date(target_date)
    best = None
    for s in snapshots:
        d = s.get("date")
        if not d or d == exclude_date:
            continue
        try:
            dd = parse_date(d)
        except Exception:
            continue
        if dd <= t:
            if best is None or dd > parse_date(best["date"]):
                best = s
    return best


def earliest_snapshot(snapshots: list[dict], exclude_date: str | None = None):
    best = None
    for s in snapshots:
        d = s.get("date")
        if not d or d == exclude_date:
            continue
        try:
            dd = parse_date(d)
        except Exception:
            continue
        if best is None or dd < parse_date(best["date"]):
            best = s
    return best


def compute_change(current, snapshots: list[dict], key_path: tuple[str, ...], days: int):
    """Return (change_value, changeNote).

    key_path is a tuple like ('youtube','subscribers') to read from history snapshot.
    Uses nearest snapshot at or before (today - days). If none, uses earliest snapshot
    and returns changeNote 'since <date> (<n> days)'. Today's snapshot is excluded as baseline.
    """
    if current is None:
        return None, None
    today = parse_date(TODAY)
    target = (today - timedelta(days=days)).isoformat()
    snap = nearest_at_or_before(snapshots, target, exclude_date=TODAY)
    note = None
    if snap is None:
        snap = earliest_snapshot(snapshots, exclude_date=TODAY)
        if snap is None:
            return None, None
        n = days_between(snap["date"], TODAY)
        note = f"since {fmt_date_label(snap['date'])} ({n} days)"
    val = snap
    for k in key_path:
        if not isinstance(val, dict):
            val = None
            break
        val = val.get(k)
    if val is None or not isinstance(val, (int, float)):
        # baseline missing value; try earliest snapshot that has the value
        if note is None:
            snap2 = earliest_snapshot(snapshots, exclude_date=TODAY)
            if snap2 and snap2 is not snap:
                val2 = snap2
                for k in key_path:
                    if not isinstance(val2, dict):
                        val2 = None
                        break
                    val2 = val2.get(k)
                if isinstance(val2, (int, float)):
                    n = days_between(snap2["date"], TODAY)
                    return current - val2, f"since {fmt_date_label(snap2['date'])} ({n} days)"
        return None, note
    return current - val, note


def metric(key, label, value, snapshots, key_path):
    c7, n7 = compute_change(value, snapshots, key_path, 7)
    c30, n30 = compute_change(value, snapshots, key_path, 30)
    # prefer the more specific note; if 30d used earliest fallback show it
    note = n30 or n7
    # but if 7d has a real baseline (no note) keep note None unless 30d fell back
    if n30 is None and n7 is None:
        note = None
    elif n30 is not None:
        note = n30
    elif n7 is not None:
        note = n7
    return {
        "key": key,
        "label": label,
        "value": value,
        "change7": c7,
        "change30": c30,
        "changeNote": note,
    }


YT_TRAFFIC_LABELS = {
    "YT_SEARCH": "YouTube search",
    "SUBSCRIBER": "Subscriber feeds",
    "SHORTS": "Shorts feed",
    "EXT_URL": "External sites",
    "NO_LINK_OTHER": "Direct or unknown",
    "RELATED_VIDEO": "Suggested videos",
    "PLAYLIST": "Playlists",
    "NOTIFICATION": "Notifications",
    "YT_CHANNEL": "Channel pages",
    "YT_OTHER_PAGE": "Other YouTube pages",
    "BROWSE": "Browse (Home)",
}


def fmt_range_label(since: str | None, until: str | None) -> str | None:
    if not since or not until:
        return None
    try:
        s = parse_date(since)
        u = parse_date(until)
    except Exception:
        return None
    same_year = s.year == u.year
    s_label = s.strftime("%b %-d") if os.name != "nt" else s.strftime("%b %#d")
    if same_year:
        u_label = u.strftime("%b %-d, %Y") if os.name != "nt" else u.strftime("%b %#d, %Y")
    else:
        s_label = s.strftime("%b %-d, %Y") if os.name != "nt" else s.strftime("%b %#d, %Y")
        u_label = u.strftime("%b %-d, %Y") if os.name != "nt" else u.strftime("%b %#d, %Y")
    return f"{s_label} - {u_label}"


def build_youtube(yt_page, yt_history, history_snapshots, social_latest=None):
    if not yt_page:
        return {
            "name": "YouTube",
            "handle": "@UnseenFaultlines",
            "url": "https://www.youtube.com/@UnseenFaultlines",
            "status": "unavailable",
            "note": "YouTube data file was not available.",
            "metrics": [],
            "extras": {},
        }, [], [], []
    totals = yt_page.get("totals", {})
    analytics = yt_page.get("analytics", {}) or {}
    subs = totals.get("subs")
    views = totals.get("views")
    videos = totals.get("videos")
    episodes = totals.get("episodes")
    shorts = totals.get("shorts")
    watch_hours = analytics.get("lifetimeWatchHours")

    metrics = [
        metric("followers", "Subscribers", subs, history_snapshots, ("youtube", "subscribers")),
        metric("views", "Views", views, history_snapshots, ("youtube", "views")),
        metric("videos", "Videos", videos, history_snapshots, ("youtube", "videos")),
        metric("episodes", "Episodes", episodes, history_snapshots, ("youtube", "episodes")),
        metric("shorts", "Shorts", shorts, history_snapshots, ("youtube", "shorts")),
    ]
    if isinstance(watch_hours, (int, float)):
        metrics.append(metric("watchHours", "Watch hours", round(watch_hours, 2), history_snapshots, ("youtube", "watchHours")))

    # traffic sources
    traffic_sources = []
    social = yt_page.get("social", {}) or {}
    yt_social = social.get("youtube", {}) or {}
    for part in yt_social.get("parts", []) or []:
        key = part.get("key")
        raw_label = part.get("label")
        label = YT_TRAFFIC_LABELS.get(key) or raw_label or key
        v = part.get("views")
        if label and isinstance(v, (int, float)):
            traffic_sources.append({"label": label, "views": v, "key": key})

    # traffic range from page data, fallback to social-latest
    since = yt_social.get("since")
    until = yt_social.get("until")
    if (not since or not until) and isinstance(social_latest, dict):
        yt_t = (social_latest.get("youtubeTraffic") or {})
        since = since or yt_t.get("since")
        until = until or yt_t.get("until")
    traffic_range = fmt_range_label(since, until)

    note_parts = []
    if analytics.get("available"):
        lag = analytics.get("lagNote")
        if lag:
            note_parts.append(lag)
    note = " ".join(note_parts) if note_parts else "Public channel totals from YouTube data."

    extras = {"trafficSources": traffic_sources}
    if traffic_range:
        extras["trafficRange"] = f"YouTube: {traffic_range}"
    platform = {
        "name": "YouTube",
        "handle": "@UnseenFaultlines",
        "url": "https://www.youtube.com/@UnseenFaultlines",
        "status": "ok",
        "note": note,
        "metrics": metrics,
        "extras": extras,
    }

    # episodes list
    ep_list = []
    for v in (yt_page.get("videos") or []):
        vid = v.get("id")
        ep_list.append({
            "id": vid,
            "title": v.get("title"),
            "type": v.get("type"),
            "published": v.get("pub"),
            "views": v.get("views"),
            "likes": v.get("likes"),
            "comments": v.get("comments"),
            "viewsChange1d": v.get("dPrev"),
            "avgViewPct": v.get("avgPct"),
            "watchHours": v.get("watchHours"),
            "url": f"https://www.youtube.com/watch?v={vid}" if vid else None,
        })

    upcoming = []
    for u in (yt_page.get("upcoming") or []):
        upcoming.append({
            "date": u.get("date"),
            "title": u.get("title"),
            "type": u.get("type"),
            "status": u.get("status"),
        })

    # build history entries from yt-history (real only) for merging
    yt_hist_entries = []
    if isinstance(yt_history, dict):
        for snap in yt_history.get("snapshots", []) or []:
            if snap.get("kind") != "real":
                continue
            d = snap.get("date")
            ch = snap.get("channel") or {}
            subs_v = ch.get("subs")
            views_v = ch.get("views")
            if not d:
                continue
            entry = {"date": d, "youtube": {}}
            if isinstance(subs_v, (int, float)):
                entry["youtube"]["subscribers"] = subs_v
            if isinstance(views_v, (int, float)):
                entry["youtube"]["views"] = views_v
            if entry["youtube"]:
                yt_hist_entries.append(entry)
    return platform, ep_list, upcoming, yt_hist_entries
def build_facebook(social_latest, history_snapshots, chart_history=None, offline=False, fb_live=None):
    fb = (social_latest or {}).get("facebook") or {}
    if not fb or not fb.get("available"):
        return {
            "name": "Facebook",
            "handle": "Unseen Faultlines",
            "url": "https://www.facebook.com/profile.php?id=61569603121389",
            "status": "unavailable",
            "note": "Facebook data was not available.",
            "metrics": [],
            "extras": {},
        }
    followers = fb.get("followers")
    posts = fb.get("posts") or []
    post_count = len(posts)
    metrics = [
        metric("followers", "Followers", followers, history_snapshots, ("facebook", "followers")),
        metric("posts", "Posts (recent)", post_count, history_snapshots, ("facebook", "posts")),
    ]

    # FB views: live daily Page insights fetched in this run; fall back to stored chart history.
    fb_live = fb_live or {}
    daily = fb_live.get("daily") or {}
    vdays = sorted(d for d, v in daily.items() if "views" in v)
    if vdays:
        views_all = sum(daily[d]["views"] for d in vdays)
        last_fb_day = vdays[-1]
        last_dt = parse_date(last_fb_day)
        w0 = (last_dt - timedelta(days=27)).isoformat()
        win = [d for d in vdays if w0 <= d <= last_fb_day]
        views_28 = sum(daily[d]["views"] for d in win) if len(win) == 28 else None
        w28_start = w0
    else:
        views_all, views_28, last_fb_day = fb_views_from_chart_history(chart_history or {})
        w28_start = None
        if last_fb_day:
            w28_start = (parse_date(last_fb_day) - timedelta(days=27)).isoformat()
    if views_all is not None:
        metrics.append({
            "key": "viewsAll", "label": f"Facebook views, all time (through {fmt_date_label(last_fb_day)})" if last_fb_day else "Facebook views, all time", "value": views_all,
            "change7": None, "change30": None, "changeNote": None,
        })
    if views_28 is not None:
        metrics.append({
            "key": "views28", "label": f"Facebook views, 28 days ({fmt_date_label(w28_start)}-{fmt_date_label(last_fb_day)})" if w28_start and last_fb_day else "Facebook views, 28 days", "value": views_28,
            "change7": None, "change30": None, "changeNote": None,
        })

    post_stats = fb.get("postStats") or {}
    # reactions/comments/shares totals on recent posts when available and fields exist
    def _sum_posts(field):
        total = 0
        seen = False
        for p in posts:
            if isinstance(p, dict) and field in p and isinstance(p.get(field), (int, float)) and not isinstance(p.get(field), bool):
                total += int(p.get(field))
                seen = True
        return total if seen else None

    if post_stats.get("available"):
        reacts = _sum_posts("reactions")
        comments = _sum_posts("comments")
        shares = _sum_posts("shares")
        if reacts is not None:
            metrics.append({"key": "reactions", "label": "Reactions (all posts)", "value": reacts, "change7": None, "change30": None, "changeNote": None})
        if comments is not None:
            metrics.append({"key": "comments", "label": "Comments (all posts)", "value": comments, "change7": None, "change30": None, "changeNote": None})
        if shares is not None:
            metrics.append({"key": "shares", "label": "Shares (all posts)", "value": shares, "change7": None, "change30": None, "changeNote": None})

    if last_fb_day:
        note = f"Views are Facebook views (times Page content was shown on screen) from Page insights, Pacific-time days through {fmt_date_label(last_fb_day)}. Reactions, comments and shares are totals on the {post_count} posts listed by Facebook."
    elif fb_live.get("error"):
        note = f"Facebook views not available: {fb_live.get('error')}. Reactions, comments and shares are totals on the {post_count} posts listed by Facebook."
    else:
        note = f"Facebook views not available yet. Reactions, comments and shares are totals on the {post_count} posts listed by Facebook."

    extras = {}
    breakdown = fb_live.get("breakdown")
    fb_views_error = fb_live.get("error")
    if isinstance(breakdown, dict) and isinstance(breakdown.get("parts"), list) and breakdown.get("parts"):
        extras["breakdowns"] = [{"title": breakdown.get("title") or "Facebook views by followers", "parts": breakdown.get("parts")}]
        end_day = breakdown.get("endDay")
        if end_day and breakdown.get("startDay"):
            extras["breakdownRange"] = f"Facebook views: 28 days {fmt_date_label(breakdown.get('startDay'))}-{fmt_date_label(end_day)}"
        elif end_day:
            extras["breakdownRange"] = f"Facebook views: 28 days ending {fmt_date_label(end_day)}"
        else:
            extras["breakdownRange"] = "Facebook: last 28 days"

    platform = {
        "name": "Facebook",
        "handle": "Unseen Faultlines",
        "url": "https://www.facebook.com/profile.php?id=61569603121389",
        "status": "ok",
        "note": note,
        "metrics": metrics,
        "extras": extras,
    }
    if fb_views_error:
        platform["_fbViewsError"] = fb_views_error
    return platform


def build_instagram(social_latest, history_snapshots):
    ig = (social_latest or {}).get("instagram") or {}
    if not ig or not ig.get("available"):
        return {
            "name": "Instagram",
            "handle": "@unseen.faultlines",
            "url": "https://www.instagram.com/unseen.faultlines/",
            "status": "unavailable",
            "note": "Instagram data was not available.",
            "metrics": [],
            "extras": {},
        }
    followers = ig.get("followers")
    media_count = ig.get("mediaCount")
    totals = ig.get("totals") or {}
    window28 = ig.get("window28") or {}
    metrics = [
        metric("followers", "Followers", followers, history_snapshots, ("instagram", "followers")),
        metric("posts", "Posts", media_count, history_snapshots, ("instagram", "posts")),
        metric("views", "Views (total)", totals.get("views"), history_snapshots, ("instagram", "views")),
        metric("reach", "Reach (total)", totals.get("reach"), history_snapshots, ("instagram", "reach")),
        metric("reach28", "Reach (28 days)", window28.get("reach"), history_snapshots, ("instagram", "reach28")),
        metric("views28", "Views (28 days)", window28.get("views"), history_snapshots, ("instagram", "views28")),
    ]
    extras = {}
    pie = ig.get("pie") or {}
    if pie.get("available") and isinstance(pie.get("parts"), list) and pie.get("parts"):
        parts = []
        for part in pie.get("parts") or []:
            label = part.get("label")
            value = part.get("value")
            if label and isinstance(value, (int, float)):
                parts.append({"label": label, "value": value})
        if parts:
            extras["breakdowns"] = [{"title": pie.get("kind") or "Breakdown", "parts": parts}]
            extras["breakdownRange"] = "Instagram: last 28 days"
    return {
        "name": "Instagram",
        "handle": "@unseen.faultlines",
        "url": "https://www.instagram.com/unseen.faultlines/",
        "status": "ok",
        "note": "Metrics from the Instagram professional account.",
        "metrics": metrics,
        "extras": extras,
    }


def build_x(x_data, history_snapshots):
    if not x_data:
        return {
            "name": "X",
            "handle": "@UnseenFaultline",
            "url": "https://x.com/UnseenFaultline",
            "status": "unavailable",
            "note": "X data file was not available.",
            "metrics": [],
            "extras": {},
        }, []
    profile = x_data.get("profile") or {}
    followers = profile.get("followers")
    following = profile.get("following")
    posts = profile.get("posts")
    recent = x_data.get("recentPosts") or []
    impressions = sum(p.get("impressions") or 0 for p in recent)
    likes = sum(p.get("likes") or 0 for p in recent)
    metrics = [
        metric("followers", "Followers", followers, history_snapshots, ("x", "followers")),
        metric("following", "Following", following, history_snapshots, ("x", "following")),
        metric("posts", "Posts", posts, history_snapshots, ("x", "posts")),
        metric("impressionsRecent", "Impressions (recent posts)", impressions, history_snapshots, ("x", "impressionsRecent")),
        metric("likesRecent", "Likes (recent posts)", likes, history_snapshots, ("x", "likesRecent")),
    ]
    note = "Numbers come from the X connector export file (not a live API pull)."
    platform = {
        "name": "X",
        "handle": "@" + (profile.get("username") or "UnseenFaultline"),
        "url": "https://x.com/" + (profile.get("username") or "UnseenFaultline"),
        "status": "ok",
        "note": note,
        "metrics": metrics,
        "extras": {},
    }
    x_posts = []
    for p in recent[:20]:
        x_posts.append({
            "at": p.get("at"),
            "text": p.get("text"),
            "impressions": p.get("impressions"),
            "likes": p.get("likes"),
            "reposts": p.get("reposts"),
            "replies": p.get("replies"),
            "isReply": p.get("isReply"),
        })
    return platform, x_posts


def build_bluesky(offline: bool, history_snapshots):
    base = {
        "name": "Bluesky",
        "handle": "@unseenfaultlines.com",
        "url": "https://bsky.app/profile/unseenfaultlines.com",
    }
    if offline:
        return {**base, "status": "unavailable", "note": "Skipped (offline mode).", "metrics": [], "extras": {}}, []
    try:
        profile = fetch_json(BSKY_PROFILE)
    except Exception as e:
        return {
            **base,
            "status": "unavailable",
            "note": f"Bluesky profile could not be fetched ({e.__class__.__name__}).",
            "metrics": [],
            "extras": {},
        }, []
    followers = profile.get("followersCount")
    following = profile.get("followsCount")
    posts_count = profile.get("postsCount")
    bsky_posts = []
    feed_note = None
    try:
        feed = fetch_json(BSKY_FEED)
        for item in (feed.get("feed") or []):
            post = (item or {}).get("post") or {}
            record = post.get("record") or {}
            bsky_posts.append({
                "at": record.get("createdAt") or post.get("indexedAt"),
                "text": record.get("text"),
                "likes": post.get("likeCount"),
                "reposts": post.get("repostCount"),
                "replies": post.get("replyCount"),
            })
    except Exception as e:
        feed_note = f"Recent posts could not be fetched ({e.__class__.__name__})."
    metrics = [
        metric("followers", "Followers", followers, history_snapshots, ("bluesky", "followers")),
        metric("following", "Following", following, history_snapshots, ("bluesky", "following")),
        metric("posts", "Posts", posts_count, history_snapshots, ("bluesky", "posts")),
    ]
    note = "Public Bluesky profile data."
    if feed_note:
        note = note + " " + feed_note
    return {
        **base,
        "status": "ok",
        "note": note,
        "metrics": metrics,
        "extras": {},
    }, bsky_posts[:20]


def build_platform_csv(analytics_dir: Path, history_snapshots):
    """Build TikTok/Rumble platform cards + top videos + day snapshots from platform-stats.csv."""
    latest, day_snapshots, top_videos = load_platform_csv(analytics_dir)

    def build_one(platform: str):
        if platform == "tiktok":
            name = "TikTok"
            handle = TIKTOK_HANDLE
            url = TIKTOK_URL
            key_label_likes = "Likes (profile total)"
        else:
            name = "Rumble"
            handle = RUMBLE_HANDLE
            url = RUMBLE_URL
            key_label_likes = "Likes (all listed videos)"

        run = latest.get(platform)
        if not run:
            return {
                "name": name,
                "handle": handle,
                "url": url,
                "status": "unavailable",
                "note": "No TikTok/Rumble stats file data available yet." if platform == "tiktok" else "No TikTok/Rumble stats file data available yet.",
                "metrics": [],
                "extras": {},
            }

        acct = run.get("account") or {}
        videos = []
        for v in run.get("videos") or []:
            views = _pc_num(v.get("views"))
            # keep rows with real view value (including 0); drop blank-view rows
            if views is None and (v.get("views") or "").strip() == "":
                continue
            videos.append(v)

        followers = _pc_num(acct.get("followers"))
        video_count = len(videos)
        views_total = sum(int(_pc_num(v.get("views")) or 0) for v in videos) if videos else None
        # if we have videos list (even if all 0) we know the total; if no good videos but account exists keep None
        if videos:
            views_total = sum(int(_pc_num(v.get("views")) or 0) for v in videos)
        else:
            views_total = None

        # likes: TikTok uses account likes (profile total); Rumble sums video likes when present
        likes_val = None
        if platform == "tiktok":
            likes_val = _pc_num(acct.get("likes"))
        else:
            like_nums = [_pc_num(v.get("likes")) for v in videos]
            if any(v is not None for v in like_nums):
                likes_val = sum(int(v or 0) for v in like_nums)
            else:
                likes_val = None

        # comments/shares summed across listed videos; shares blank for all = None
        comment_nums = [_pc_num(v.get("comments")) for v in videos]
        comments_val = sum(int(v or 0) for v in comment_nums) if videos and any(v is not None for v in comment_nums) else (0 if videos and any((v.get("comments") or "").strip() != "" for v in videos) else None)
        share_nums = [_pc_num(v.get("shares")) for v in videos]
        shares_val = sum(int(v or 0) for v in share_nums) if any(v is not None for v in share_nums) else None

        if comments_val is None and videos:
            # if comments column exists as 0s we would have caught; leave None
            pass

        note_time = _pc_note_time(run.get("collected_at") or "")
        note = f"Read {note_time} from the daily TikTok/Rumble stats file."

        metrics = [
            metric("followers", "Followers", int(followers) if followers is not None else None, history_snapshots, (platform, "followers")),
            metric("videos", "Videos (listed)", video_count if run else None, history_snapshots, (platform, "videos")),
            metric("views", "Views (all listed videos)", int(views_total) if views_total is not None else None, history_snapshots, (platform, "views")),
            metric("likes", key_label_likes, int(likes_val) if likes_val is not None else None, history_snapshots, (platform, "likes")),
            metric("comments", "Comments (all listed videos)", int(comments_val) if comments_val is not None else None, history_snapshots, (platform, "comments")),
            metric("shares", "Shares (all listed videos)", int(shares_val) if shares_val is not None else None, history_snapshots, (platform, "shares")),
        ]

        return {
            "name": name,
            "handle": handle,
            "url": url,
            "status": "ok",
            "note": note,
            "metrics": metrics,
            "extras": {},
        }

    platforms = {
        "tiktok": build_one("tiktok"),
        "rumble": build_one("rumble"),
    }
    return platforms, top_videos, day_snapshots

def _num(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def _denver_day(iso: str | None):
    if not iso:
        return None
    try:
        d = datetime.fromisoformat(str(iso).replace("Z", "+00:00"))
        if d.tzinfo is None:
            return d.date()
        return d.astimezone(DENVER).date()
    except Exception:
        try:
            return datetime.fromisoformat(str(iso)[:10]).date()
        except Exception:
            return None


def _label_day(d) -> str:
    return f"{d.strftime('%b')} {d.day}"


def build_overview(platforms, merged_history, yt_page, social_latest, x_data, bsky_posts, bluesky_ok):
    today = datetime.now(DENVER).date()
    start = today - timedelta(days=7)  # baseline day for "last 7 days"
    win_start = start + timedelta(days=1)
    rng = f"{_label_day(win_start)}-{_label_day(today)}"
    sl = social_latest or {}
    ig = sl.get("instagram") or {}
    fb = sl.get("facebook") or {}

    def pm(site, key):
        for m in (platforms.get(site) or {}).get("metrics") or []:
            if m.get("key") == key:
                return _num(m.get("value"))
        return None

    tiles = []
    # Row 2: views by site
    xr = (x_data or {}).get("recentPosts") if isinstance(x_data, dict) else None
    if isinstance(xr, list):
        xv = sum((_num(p.get("impressions")) or 0) for p in xr)
        tiles.append({"key": "xViews", "label": "X views", "value": xv,
                      "note": f"Impressions on {len(xr)} recent X posts, all time"})
    else:
        tiles.append({"key": "xViews", "label": "X views", "value": None, "note": "X data file not available"})
    igv = _num((ig.get("totals") or {}).get("views")) if ig.get("available") else None
    tiles.append({"key": "igViews", "label": "Instagram views", "value": igv,
                  "note": "All posts, all time" if igv is not None else "Not available"})
    # Facebook views: all-time sum of stored daily FB views (from chart-history).
    fb_views_all = None
    fb_last_day = None
    try:
        chart_history = (platforms.get("_chartHistory") or {})  # not used; handled via closure below
    except Exception:
        chart_history = {}
    # values computed by caller and injected via social_latest/merged context not available here;
    # so read from platforms.facebook metrics if present.
    for m in (platforms.get("facebook") or {}).get("metrics") or []:
        if m.get("key") == "viewsAll":
            fb_views_all = _num(m.get("value"))
    fb_note_day = (platforms.get("facebook") or {}).get("_fbLastDay")
    fb_live_err = (platforms.get("facebook") or {}).get("_fbLiveError")
    if fb_views_all is not None:
        note = "Facebook views, all Page content, all time"
        if fb_note_day:
            note += f" (through {fmt_date_label(fb_note_day)})"
        tiles.append({"key": "fbViews", "label": "Facebook views", "value": fb_views_all, "note": note})
    else:
        # Keep "Needs permission" only if the error is a permission error; otherwise "Not available".
        fb_err = fb_live_err or (platforms.get("facebook") or {}).get("_fbViewsError")
        low = str(fb_err or "").lower()
        if fb_err and ("permission" in low or "(#10)" in low or "code 10" in low or "code 200" in low):
            tiles.append({"key": "fbViews", "label": "Facebook views", "value": None, "text": "Needs permission",
                          "note": "Facebook error: " + str(fb_err)})
        elif fb_err:
            tiles.append({"key": "fbViews", "label": "Facebook views", "value": None, "text": "Not available",
                          "note": str(fb_err)})
        else:
            tiles.append({"key": "fbViews", "label": "Facebook views", "value": None, "text": "Not available",
                          "note": "Facebook Page view history not available yet"})

    # Row 3: engagement
    def eng(field_x, field_b, field_ig, yt_field, fb_field=None):
        parts, missing = [], []
        yt_t = _num(((yt_page or {}).get("totals") or {}).get(yt_field)) if yt_field else None
        if yt_field:
            (parts.append(("YouTube", yt_t)) if yt_t is not None else missing.append("YouTube"))
        else:
            missing.append("YouTube")
        if isinstance(xr, list):
            parts.append(("X", sum((_num(p.get(field_x)) or 0) for p in xr)))
        else:
            missing.append("X")
        reels = ig.get("reels")
        if ig.get("available") and isinstance(reels, list) and all(field_ig in r for r in reels):
            parts.append(("Instagram", sum((_num(r.get(field_ig)) or 0) for r in reels)))
        else:
            missing.append("Instagram")
        if bluesky_ok and isinstance(bsky_posts, list):
            parts.append(("Bluesky", sum((_num(p.get(field_b)) or 0) for p in bsky_posts)))
        else:
            missing.append("Bluesky")
        # Facebook: totals from recent posts when available
        fb_posts = fb.get("posts") if isinstance(fb, dict) else None
        fb_post_stats = (fb.get("postStats") or {}) if isinstance(fb, dict) else {}
        if fb_field and isinstance(fb_posts, list) and fb_post_stats.get("available") and all(fb_field in p for p in fb_posts):
            parts.append(("Facebook", sum((_num(p.get(fb_field)) or 0) for p in fb_posts)))
        else:
            missing.append("Facebook")
        return parts, missing

    for key, label, fx, fb_, fi, fy, fbf in [
        ("likes", "Total likes", "likes", "likes", "likes", "likes", "reactions"),
        ("comments", "Total comments and replies", "replies", "replies", "comments", "comments", "comments"),
        ("shares", "Total shares and reposts", "reposts", "reposts", "shares", None, "shares"),
    ]:
        parts, missing = eng(fx, fb_, fi, fy, fbf)
        note = "Includes " + ", ".join(n for n, _ in parts) if parts else "No data"
        if key == "likes" and any(n == "Facebook" for n, _ in parts):
            note += " (Facebook counts all reactions)"
        if key == "shares" and isinstance(xr, list):
            q = sum((_num(p.get("quotes")) or 0) for p in xr)
            if q:
                parts = [(n, v + q if n == "X" else v) for n, v in parts]
                note += " (X includes quote posts)"
        if missing:
            note += "; no data from " + " and ".join(missing)
        tiles.append({"key": key, "label": label, "value": sum(v for _, v in parts) if parts else None, "note": note,
                      "parts": {n: v for n, v in parts}})

    # Row 4: last 7 days
    base = None
    for s in merged_history or []:
        if s.get("date") == start.isoformat():
            base = s
    # followers gained
    fg_parts, fg_missing = [], []
    names = {"youtube": "YouTube", "facebook": "Facebook", "instagram": "Instagram", "x": "X", "bluesky": "Bluesky"}
    chart_days = ((platforms.get("_chartHistory") or {}).get("days") or {})
    chart_base = chart_days.get(start.isoformat()) if isinstance(chart_days, dict) else None
    for site, hk in [("youtube", "subscribers"), ("facebook", "followers"), ("instagram", "followers"), ("x", "followers"), ("bluesky", "followers")]:
        b = _num(((base or {}).get(site) or {}).get(hk))
        # FB follower baseline fallback: chart-history page_follows (subscribers) for Dec 7 etc.
        if b is None and site == "facebook" and isinstance(chart_base, dict):
            b = _num(((chart_base.get("facebook") or {}).get("subscribers")))
        if b is None and site == "facebook":
            b = _num(((FB_LIVE_REF.get("daily") or {}).get(start.isoformat()) or {}).get("followers"))
        cur = pm(site, "followers")
        if b is not None and cur is not None:
            fg_parts.append((names[site], cur - b))
        else:
            fg_missing.append(names[site])
    note = (f"{_label_day(start)} to {_label_day(today)}: " + ", ".join(f"{n} {v:+d}" for n, v in fg_parts)) if fg_parts else "No baseline"
    if fg_missing:
        note += "; no " + _label_day(start) + " count for " + ", ".join(fg_missing)
    tiles.append({"key": "followersGained7", "label": "Followers gained, last 7 days",
                  "value": sum(v for _, v in fg_parts) if fg_parts else None, "note": note})
    # views gained
    bv = _num(((base or {}).get("youtube") or {}).get("views"))
    cv = pm("youtube", "views")
    if bv is not None and cv is not None:
        tiles.append({"key": "viewsGained7", "label": "Views gained, last 7 days", "value": cv - bv,
                      "note": f"YouTube only, {_label_day(start)} to {_label_day(today)}; no 7-day history yet for Instagram or X; Bluesky does not share views"})
    else:
        tiles.append({"key": "viewsGained7", "label": "Views gained, last 7 days", "value": None,
                      "note": f"No YouTube view count saved for {_label_day(start)}"})
    # posts published
    pp = {}
    vids = (yt_page or {}).get("videos")
    if isinstance(vids, list):
        pp["YouTube"] = sum(1 for v in vids if v.get("pub") and win_start.isoformat() <= str(v.get("pub"))[:10] <= today.isoformat())
    if isinstance(xr, list):
        pp["X"] = sum(1 for p in xr if (d := _denver_day(p.get("at"))) and win_start <= d <= today)
    if ig.get("available") and isinstance(ig.get("reels"), list):
        pp["Instagram"] = sum(1 for p in ig["reels"] if (d := _denver_day(p.get("at"))) and win_start <= d <= today)
    if fb.get("available") and isinstance(fb.get("posts"), list):
        pp["Facebook"] = sum(1 for p in fb["posts"] if (d := _denver_day(p.get("at"))) and win_start <= d <= today)
    if bluesky_ok and isinstance(bsky_posts, list):
        pp["Bluesky"] = sum(1 for p in bsky_posts if (d := _denver_day(p.get("at"))) and win_start <= d <= today)
    missing = [n for n in ["YouTube", "X", "Instagram", "Facebook", "Bluesky"] if n not in pp]
    note = f"Published {rng}: " + ", ".join(f"{n} {v}" for n, v in pp.items())
    if missing:
        note += "; no data from " + ", ".join(missing)
    tiles.append({"key": "postsPublished7", "label": "Posts published, last 7 days",
                  "value": sum(pp.values()) if pp else None, "note": note})
    return {"tiles": tiles}


def merge_history(existing_snapshots: list[dict], yt_hist_entries: list[dict], fb_ig_history: list[dict], today_snap: dict, platform_day_snaps: list[dict] | None = None) -> list[dict]:
    by_date: dict[str, dict] = {}

    def ensure(d: str) -> dict:
        if d not in by_date:
            by_date[d] = {"date": d}
        return by_date[d]

    # merge older FB/IG history
    for s in fb_ig_history or []:
        d = s.get("date")
        if not d:
            continue
        e = ensure(d)
        if isinstance(s.get("fb"), (int, float)):
            e.setdefault("facebook", {})["followers"] = s["fb"]
        if isinstance(s.get("ig"), (int, float)):
            e.setdefault("instagram", {})["followers"] = s["ig"]
        # media count not in social-history but keep if present
        if isinstance(s.get("igMedia"), (int, float)):
            e.setdefault("instagram", {})["posts"] = s["igMedia"]

    # merge older YouTube history
    for s in yt_hist_entries or []:
        d = s.get("date")
        if not d:
            continue
        e = ensure(d)
        yt = s.get("youtube") or {}
        if yt:
            e.setdefault("youtube", {}).update({k: v for k, v in yt.items() if v is not None})

    # merge existing history from our own history file
    for s in existing_snapshots or []:
        d = s.get("date")
        if not d:
            continue
        e = ensure(d)
        for k in ("youtube", "x", "bluesky", "facebook", "instagram", "tiktok", "rumble"):
            if isinstance(s.get(k), dict):
                e.setdefault(k, {}).update({kk: vv for kk, vv in s[k].items() if vv is not None})

    # merge TikTok/Rumble day snapshots derived from platform-stats.csv
    for s in (platform_day_snaps or []):
        d = s.get("date")
        if not d:
            continue
        e = ensure(d)
        for k in ("tiktok", "rumble"):
            if isinstance(s.get(k), dict) and s[k]:
                e.setdefault(k, {}).update({kk: vv for kk, vv in s[k].items() if vv is not None})

    # add/replace today's snapshot
    d = today_snap["date"]
    e = ensure(d)
    for k in ("youtube", "x", "bluesky", "facebook", "instagram", "tiktok", "rumble"):
        if isinstance(today_snap.get(k), dict):
            e.setdefault(k, {}).update({kk: vv for kk, vv in today_snap[k].items() if vv is not None})

    # sort and clean
    out = []
    for d in sorted(by_date.keys()):
        item = {"date": d}
        for k in ("youtube", "x", "bluesky", "facebook", "instagram", "tiktok", "rumble"):
            v = by_date[d].get(k)
            if isinstance(v, dict) and v:
                item[k] = v
        out.append(item)
    return out


def build_today_snapshot(platforms: dict) -> dict:
    snap = {"date": TODAY}

    def get_metric(pkey, mkey):
        p = platforms.get(pkey) or {}
        for m in p.get("metrics") or []:
            if m.get("key") == mkey:
                return m.get("value")
        return None

    yt = {}
    for mk, outk in [("followers", "subscribers"), ("views", "views"), ("videos", "videos"), ("episodes", "episodes"), ("shorts", "shorts"), ("watchHours", "watchHours")]:
        v = get_metric("youtube", mk)
        if isinstance(v, (int, float)):
            yt[outk] = v
    if yt:
        snap["youtube"] = yt

    x = {}
    for mk, outk in [("followers", "followers"), ("following", "following"), ("posts", "posts"), ("impressionsRecent", "impressionsRecent"), ("likesRecent", "likesRecent")]:
        v = get_metric("x", mk)
        if isinstance(v, (int, float)):
            x[outk] = v
    if x:
        snap["x"] = x

    bs = {}
    for mk, outk in [("followers", "followers"), ("following", "following"), ("posts", "posts")]:
        v = get_metric("bluesky", mk)
        if isinstance(v, (int, float)):
            bs[outk] = v
    if bs:
        snap["bluesky"] = bs

    fb = {}
    for mk, outk in [("followers", "followers"), ("posts", "posts")]:
        v = get_metric("facebook", mk)
        if isinstance(v, (int, float)):
            fb[outk] = v
    if fb:
        snap["facebook"] = fb

    ig = {}
    for mk, outk in [("followers", "followers"), ("posts", "posts"), ("views", "views"), ("reach", "reach"), ("reach28", "reach28"), ("views28", "views28")]:
        v = get_metric("instagram", mk)
        if isinstance(v, (int, float)):
            ig[outk] = v
    if ig:
        snap["instagram"] = ig

    return snap


def generated_label(now: datetime) -> str:
    # e.g. "Dec 14, 12:55 PM MT"
    # Use Denver local time
    local = now.astimezone(DENVER)
    month_day = local.strftime("%b ") + str(local.day)
    hour = local.strftime("%I").lstrip("0") or "12"
    minute = local.strftime("%M")
    ampm = local.strftime("%p")
    return f"{month_day}, {hour}:{minute} {ampm} MT"


# ---------------------------------------------------------------------------
# Per-platform status for the "Coming up" schedule (YT / FB / X / IG).
# Stages: backlog, in_progress, scheduled, posted, canceled, failed, nodata.
# Only statuses that a real file records are used; anything else is "nodata".
# ---------------------------------------------------------------------------
SCHEDULE_STAGES = ("backlog", "in_progress", "scheduled", "posted", "canceled", "failed", "nodata")


def _norm_title(t) -> str:
    t = str(t or "").lower().replace("#shorts", "")
    return "".join(ch for ch in t if ch.isalnum())


def _parse_iso(s):
    if not s:
        return None
    try:
        d = datetime.fromisoformat(str(s).replace("Z", "+00:00"))
        return d if d.tzinfo else d.replace(tzinfo=timezone.utc)
    except Exception:
        return None


def build_schedule_status(upcoming: list, analytics_dir: Path, social_latest, x_data) -> list:
    """Attach videoId + platforms{yt,fb,x,ig,tt,ru} to each upcoming item, using only real records."""
    uf_root = Path(analytics_dir).parent
    state = uf_root / "automation" / "state"
    now = datetime.now(timezone.utc)

    up_file, _ = safe_load(Path(analytics_dir) / "upcoming.json", "upcoming.json")
    up_by_title = {}
    for u in ((up_file or {}).get("upcoming") or []):
        if u.get("video_id"):
            up_by_title[_norm_title(u.get("title"))] = u.get("video_id")

    uploads, _ = safe_load(state / "uploads.json", "uploads.json")
    up_videos = (uploads or {}).get("videos") or {}
    by_vid = {v.get("video_id"): (k, v) for k, v in up_videos.items() if isinstance(v, dict)}

    yt_live, _ = safe_load(state / "yt-live.json", "yt-live.json")
    live_by_vid = {v.get("video_id"): v for v in ((yt_live or {}).get("videos") or [])}

    fb_state, _ = safe_load(state / "posted.json", "posted.json")
    fb_by_vid = {}
    for p in ((fb_state or {}).get("posts") or []):
        if p.get("youtube_id"):
            fb_by_vid[p["youtube_id"]] = p
    fb_live_ids = {p.get("id") for p in (((social_latest or {}).get("facebook") or {}).get("posts") or [])}

    ig_state, _ = safe_load(state / "ig_posted.json", "ig_posted.json")
    ig_shas = {r.get("sha256") for r in ((ig_state or {}).get("reels") or []) if r.get("sha256")}
    ig_files = {r.get("file") for r in ((ig_state or {}).get("reels") or []) if r.get("file")}

    xlog_text = ""
    try:
        xlog_text = (uf_root / "x-profile" / "post-log.md").read_text(encoding="utf-8")
    except Exception:
        xlog_text = ""
    # Only count lines that record an actual X status URL (skip/"not posted" lines have none).
    x_posted_lines = [ln for ln in xlog_text.splitlines() if "x.com/UnseenFaultline/status/" in ln]
    x_recent_ids = {p.get("id") for p in ((x_data or {}).get("recentPosts") or [])}

    out = []
    for it in upcoming:
        it = dict(it)
        vid = up_by_title.get(_norm_title(it.get("title")))
        it["videoId"] = vid
        plats = {"yt": "nodata", "fb": "nodata", "x": "nodata", "ig": "nodata", "tt": "nodata", "ru": "nodata"}
        src = {}

        # YouTube: live check file (Data API) first, else the upcoming list status.
        lv = live_by_vid.get(vid) if vid else None
        if lv:
            st = lv.get("status")
            if st == "scheduled":
                plats["yt"] = "scheduled"
            elif st == "public":
                plats["yt"] = "posted"
            elif st == "held":
                plats["yt"] = "backlog"
            src["yt"] = "automation/state/yt-live.json"
        if plats["yt"] == "nodata":
            s0 = str(it.get("status") or "").lower()
            if s0 == "scheduled":
                plats["yt"] = "scheduled"
            elif s0 == "planned":
                plats["yt"] = "backlog"
            elif s0 in ("posted", "published", "live"):
                plats["yt"] = "posted"
            src["yt"] = "analytics/yt-page-data.json upcoming"

        key, upv = by_vid.get(vid, (None, None)) if vid else (None, None)
        kind = (lv or {}).get("kind") or (upv or {}).get("kind")

        if vid:
            # Facebook: Page posts are main episodes only (Shorts are not posted to the Page -> no record -> nodata).
            fp = fb_by_vid.get(vid)
            if fp:
                sched = _parse_iso(fp.get("scheduled_publish_time"))
                if fp.get("facebook_post_id") and fp.get("facebook_post_id") in fb_live_ids:
                    plats["fb"] = "posted"
                elif sched and sched > now:
                    plats["fb"] = "scheduled"
                elif sched and sched <= now:
                    plats["fb"] = "posted"
                elif not sched and fp.get("posted_at"):
                    plats["fb"] = "posted"
                src["fb"] = "automation/state/posted.json"

            # Instagram: Reels are Shorts only; posted if the Short's file/sha is in ig_posted.json.
            if kind == "short" and upv:
                sha = upv.get("sha256")
                fname = Path(str(upv.get("file") or "")).name
                if (sha and sha in ig_shas) or (fname and fname in ig_files):
                    plats["ig"] = "posted"
                    src["ig"] = "automation/state/ig_posted.json"

            # X: posted if the X post log records this video ID on a line with an X status URL.
            if any(vid in ln for ln in x_posted_lines):
                plats["x"] = "posted"
                src["x"] = "x-profile/post-log.md"

        it["platforms"] = plats
        it["platformSources"] = src
        out.append(it)
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(description="Build UF admin stats.json")
    ap.add_argument("--analytics", default="/workspace/unseen-faultlines/analytics", help="Directory containing yt-page-data.json, yt-history.json, social-latest.json, social-history.json")
    ap.add_argument("--x-file", default=None, help="Path to x-latest.json")
    ap.add_argument("--out", default="stats.json", help="Output stats.json path")
    ap.add_argument("--history", default="history.json", help="Own history.json path")
    ap.add_argument("--offline", action="store_true", help="Skip network fetches (Bluesky)")
    args = ap.parse_args(argv)

    analytics_dir = Path(args.analytics)
    x_path = Path(args.x_file) if args.x_file else None
    out_path = Path(args.out)
    history_path = Path(args.history)

    yt_page, _ = safe_load(analytics_dir / "yt-page-data.json", "yt-page-data.json")
    yt_history, _ = safe_load(analytics_dir / "yt-history.json", "yt-history.json")
    social_latest, _ = safe_load(analytics_dir / "social-latest.json", "social-latest.json")
    social_history, _ = safe_load(analytics_dir / "social-history.json", "social-history.json")

    x_data = None
    if x_path:
        x_data, _ = safe_load(x_path, "x-latest.json")
    else:
        # convenience fallback
        candidate = analytics_dir / "x-latest.json"
        if candidate.exists():
            x_data, _ = safe_load(candidate, "x-latest.json")

    existing_history, _ = safe_load(history_path, "history.json")
    existing_snapshots = []
    if isinstance(existing_history, dict):
        existing_snapshots = existing_history.get("snapshots") or []
    elif isinstance(existing_history, list):
        existing_snapshots = existing_history

    # Build platforms using existing+merged history as baseline for change computation.
    # First build a preliminary merged history (without today's full metrics) to compute changes.
    fb_ig_history = (social_history or {}).get("snapshots") or []

    # preliminary yt entries for history baseline
    yt_hist_entries = []
    if isinstance(yt_history, dict):
        for snap in yt_history.get("snapshots", []) or []:
            if snap.get("kind") != "real":
                continue
            d = snap.get("date")
            ch = snap.get("channel") or {}
            if not d:
                continue
            entry = {"date": d, "youtube": {}}
            if isinstance(ch.get("subs"), (int, float)):
                entry["youtube"]["subscribers"] = ch["subs"]
            if isinstance(ch.get("views"), (int, float)):
                entry["youtube"]["views"] = ch["views"]
            if entry["youtube"]:
                yt_hist_entries.append(entry)

    pc_platforms, platform_videos, platform_days = build_platform_csv(analytics_dir, [])
    prelim_history = merge_history(existing_snapshots, yt_hist_entries, fb_ig_history, {"date": TODAY}, platform_days)
    chart_history = load_chart_history(analytics_dir, out_path, Path(args.history))
    fb_live = {"daily": {}, "breakdown": None, "error": None}
    if not args.offline:
        fb_live["daily"], fb_live["error"] = fetch_fb_daily()
        FB_LIVE_REF.clear()
        FB_LIVE_REF.update(fb_live)
        fb_live["breakdown"], _bd_err = fetch_fb_breakdown()

    youtube_platform, episodes, upcoming, _ = build_youtube(yt_page, yt_history, prelim_history, social_latest)
    facebook_platform = build_facebook(social_latest, prelim_history, chart_history, args.offline, fb_live)
    instagram_platform = build_instagram(social_latest, prelim_history)
    x_platform, x_posts = build_x(x_data, prelim_history)
    bluesky_platform, bsky_posts = build_bluesky(args.offline, prelim_history)

    platforms = {
        "youtube": youtube_platform,
        "x": x_platform,
        "bluesky": bluesky_platform,
        "facebook": facebook_platform,
        "instagram": instagram_platform,
        "tiktok": pc_platforms["tiktok"],
        "rumble": pc_platforms["rumble"],
    }

    today_snap = build_today_snapshot(platforms)
    # make sure today's snapshot reflects real values even if metric computation used prelim
    merged = merge_history(existing_snapshots, yt_hist_entries, fb_ig_history, today_snap, platform_days)

    # Recompute metrics with final merged history (so change7/30 use full history incl. today)
    youtube_platform, episodes, upcoming, _ = build_youtube(yt_page, yt_history, merged, social_latest)
    facebook_platform = build_facebook(social_latest, merged, chart_history, args.offline, fb_live)
    instagram_platform = build_instagram(social_latest, merged)
    x_platform, x_posts = build_x(x_data, merged)
    # Bluesky already fetched (or skipped) above; recompute metrics only using merged history.
    if bluesky_platform.get("status") == "ok":
        # rebuild metrics with merged history but keep fetched posts/note
        # easiest: just recompute change values by rebuilding platform
        pass
    pc_platforms, platform_videos, platform_days = build_platform_csv(analytics_dir, merged)
    platforms = {
        "youtube": youtube_platform,
        "x": x_platform,
        "bluesky": bluesky_platform,
        "facebook": facebook_platform,
        "instagram": instagram_platform,
        "tiktok": pc_platforms["tiktok"],
        "rumble": pc_platforms["rumble"],
    }
    try:
        upcoming = build_schedule_status(upcoming, analytics_dir, social_latest, x_data)
    except Exception as e:
        print(f"schedule status skipped: {e.__class__.__name__}", file=sys.stderr)

    # Inject chart-history for overview helpers (FB follower baseline / last day) without leaking into output.
    fb_views_all, _fb_views_28, fb_last_day = fb_views_from_chart_history(chart_history or {})
    platforms["_chartHistory"] = chart_history or {}
    facebook_platform["_fbLastDay"] = fb_last_day
    _vd = sorted(d for d, v in (fb_live.get("daily") or {}).items() if "views" in v)
    if _vd:
        facebook_platform["_fbLastDay"] = _vd[-1]
    facebook_platform["_fbLiveError"] = fb_live.get("error")
    # Carry over any FB views breakdown fetch error (already stored on platform) for overview note logic.

    today_snap = build_today_snapshot(platforms)
    merged = merge_history(existing_snapshots, yt_hist_entries, fb_ig_history, today_snap, platform_days)

    try:
        overview = build_overview(platforms, merged, yt_page, social_latest, x_data, bsky_posts, bluesky_platform.get("status") == "ok")
    except Exception as e:
        overview = {"tiles": [], "error": e.__class__.__name__}
    # remove internal helper key before writing
    platforms.pop("_chartHistory", None)
    for p in platforms.values():
        if isinstance(p, dict):
            p.pop("_fbLastDay", None)
            p.pop("_fbViewsError", None)
            p.pop("_fbLiveError", None)

    now = datetime.now(DENVER)
    stats = {
        "overview": overview,
        "generatedAt": now.isoformat(),
        "generatedLabel": generated_label(now),
        "platforms": platforms,
        "episodes": episodes,
        "upcoming": upcoming,
        "history": merged,
        "platformVideos": platform_videos,
        "xPosts": x_posts,
        "bskyPosts": bsky_posts,
        "connectLater": [
            {
                "platform": "X",
                "steps": [
                    "An official X API token is needed for automatic daily pulls.",
                    "Until then, numbers come from the x connector file (x-latest.json).",
                    "Generate a read-only token in the X developer portal and add it to the collector config on the box.",
                ],
            }
        ],
    }

    out_path.parent.mkdir(parents=True, exist_ok=True)
    with out_path.open("w", encoding="utf-8") as f:
        json.dump(stats, f, indent=2, ensure_ascii=False)
        f.write("\n")

    # write history file
    history_path.parent.mkdir(parents=True, exist_ok=True)
    history_out = {"schema": 1, "snapshots": merged}
    with history_path.open("w", encoding="utf-8") as f:
        json.dump(history_out, f, indent=2, ensure_ascii=False)
        f.write("\n")

    # short confirmation to stderr only (no tokens/emails) - but keep it minimal
    print(f"OK stats={out_path} history={history_path} platforms={len(platforms)} episodes={len(episodes)}")


if __name__ == "__main__":
    main()



