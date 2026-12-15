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


DATA_START = "2026-11-20"  # first Unseen Faultlines YouTube upload; admin data never starts earlier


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
                    # Hard start: drop every day before the first Unseen Faultlines upload.
                    if isinstance(data.get("days"), dict):
                        data = dict(data)
                        data["days"] = {d: v for d, v in data["days"].items() if str(d)[:10] >= DATA_START}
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
        "change7Note": n7,
        "change30Note": n30,
        "changeNote": note,
    }


YT_TRAFFIC_LABELS = {
    "YT_SEARCH": "YouTube search",
    "SUBSCRIBER": "Subscriptions feed",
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


def clamp_to_data_start(value):
    """Clamp an ISO date used in a label to the dashboard's first real day."""
    if not value:
        return value
    try:
        return max(parse_date(str(value)), parse_date(DATA_START)).isoformat()
    except Exception:
        return value


def starts_before_data(value) -> bool:
    if not value:
        return False
    try:
        return parse_date(str(value)) < parse_date(DATA_START)
    except Exception:
        return False


def insight_range_dates(value):
    """Read explicit insight range dates without assuming an unrecorded range."""
    if not isinstance(value, dict):
        return None, None
    start = value.get("startDay") or value.get("start") or value.get("since")
    end = value.get("endDay") or value.get("end") or value.get("until")
    try:
        start = parse_date(str(start)).isoformat() if start else None
        end = parse_date(str(end)).isoformat() if end else None
    except Exception:
        return None, None
    return start, end


def build_youtube(yt_page, yt_history, history_snapshots, social_latest=None, yt_shares=None):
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
    metrics.append({
        "key": "shares",
        "label": "Shares (since Nov 20)",
        "value": _num((yt_shares or {}).get("shares")) if isinstance(yt_shares, dict) else None,
        "change7": None,
        "change30": None,
        "changeNote": None,
    })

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
    since = clamp_to_data_start(since)
    # Traffic sources come from YouTube Analytics, which lags: end the label at the last complete day.
    last_complete = analytics.get("lastDataDay") if isinstance(analytics, dict) else None
    if until and last_complete:
        try:
            if parse_date(str(until)) > parse_date(str(last_complete)):
                until = str(last_complete)[:10]
        except Exception:
            pass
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
    # "Change since previous snapshot": find the snapshot dPrev compares against
    # (the latest real snapshot taken before the current one) and label it with its time.
    prev_snapshot_label = None
    try:
        snaps = [x for x in ((yt_history or {}).get("snapshots") or []) if isinstance(x, dict) and x.get("taken_at")]
        snaps.sort(key=lambda x: _parse_iso(x["taken_at"]) or datetime.min.replace(tzinfo=timezone.utc))
        cur_taken = _parse_iso(yt_page.get("updated"))
        earlier = [x for x in snaps if cur_taken is None or (_parse_iso(x["taken_at"]) and _parse_iso(x["taken_at"]) < cur_taken)]
        if earlier:
            t = _parse_iso(earlier[-1]["taken_at"]).astimezone(ZoneInfo("America/Denver"))
            prev_snapshot_label = f"{t.strftime('%b')} {t.day}, {t.strftime('%I').lstrip('0')}:{t.strftime('%M %p')} MT"
    except Exception:
        prev_snapshot_label = None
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
    platform["episodesPrevSnapshot"] = prev_snapshot_label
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
        metric("posts", "Posts", post_count, history_snapshots, ("facebook", "posts")),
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
        views_28_label = "Facebook views, 28 days"
        if w28_start and last_fb_day:
            if starts_before_data(w28_start):
                views_28_label = f"Facebook views since Nov 20 ({fmt_date_label(DATA_START)}-{fmt_date_label(last_fb_day)})"
            else:
                views_28_label = f"Facebook views, 28 days ({fmt_date_label(w28_start)}-{fmt_date_label(last_fb_day)})"
        metrics.append({
            "key": "views28", "label": views_28_label, "value": views_28,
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
        start_day = breakdown.get("startDay")
        if end_day and start_day:
            if starts_before_data(start_day):
                extras["breakdownRange"] = f"Facebook views since Nov 20 ({fmt_date_label(DATA_START)}-{fmt_date_label(end_day)})"
            else:
                extras["breakdownRange"] = f"Facebook views: 28 days {fmt_date_label(start_day)}-{fmt_date_label(end_day)}"
        elif end_day:
            try:
                inferred_start = (parse_date(end_day) - timedelta(days=27)).isoformat()
            except Exception:
                inferred_start = None
            if starts_before_data(inferred_start):
                extras["breakdownRange"] = f"Facebook views since Nov 20 ({fmt_date_label(DATA_START)}-{fmt_date_label(end_day)})"
            else:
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


def build_instagram(social_latest, history_snapshots, period_range_totals=None):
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
    range_all = ((period_range_totals or {}).get("instagram") or {}).get("all") if isinstance(period_range_totals, dict) else None
    views_total = _num(range_all.get("views")) if isinstance(range_all, dict) and "views" in range_all else totals.get("views")
    window28 = ig.get("window28") or {}
    w28_start, w28_end = insight_range_dates(window28)
    if not w28_start:
        # Instagram's 28-day window ends today; its start is 27 days earlier.
        w28_start = (parse_date(TODAY) - timedelta(days=27)).isoformat()
        w28_end = w28_end or parse_date(TODAY).isoformat()

    def instagram_28_label(name):
        if starts_before_data(w28_start):
            suffix = f" ({fmt_date_label(DATA_START)}-{fmt_date_label(w28_end)})" if w28_end else ""
            return f"{name} since Nov 20{suffix}"
        return f"{name} (28 days)"

    metrics = [
        metric("followers", "Followers", followers, history_snapshots, ("instagram", "followers")),
        metric("posts", "Posts", media_count, history_snapshots, ("instagram", "posts")),
        metric("views", "Views (total)", views_total, history_snapshots, ("instagram", "views")),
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
            pie_start, pie_end = insight_range_dates(pie)
            range_start = pie_start or w28_start
            range_end = pie_end or w28_end
            if starts_before_data(range_start):
                suffix = f" ({fmt_date_label(DATA_START)}-{fmt_date_label(range_end)})" if range_end else ""
                extras["breakdownRange"] = "Instagram: last 28 days"
            else:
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


def build_periods(platforms, merged_history, chart_history, yt_page, social_latest,
                  x_data, bsky_posts, bluesky_ok, platform_videos, today=None,
                  period_range_totals=None, yt_shares=None):
    """Build the six whole-page totals and per-platform cards for each date window."""
    if today is None:
        today = parse_date(TODAY)
    elif isinstance(today, str):
        today = parse_date(today)
    site_names = [
        ("youtube", "YouTube"), ("facebook", "Facebook"),
        ("instagram", "Instagram"), ("x", "X"), ("bluesky", "Bluesky"),
        ("tiktok", "TikTok"), ("rumble", "Rumble"),
    ]
    sl = social_latest or {}
    ig = sl.get("instagram") or {}
    fb = sl.get("facebook") or {}
    chart_days = (chart_history or {}).get("days") or {}
    if not isinstance(chart_days, dict):
        chart_days = {}

    instagram_ranges = {}
    if isinstance(period_range_totals, dict) and isinstance(period_range_totals.get("instagram"), dict):
        instagram_ranges = period_range_totals["instagram"]
    instagram_all_range = instagram_ranges.get("all")

    def has_instagram_all(kind):
        return isinstance(instagram_all_range, dict) and kind in instagram_all_range

    def instagram_all_value(kind, fallback=None):
        if has_instagram_all(kind):
            return _num(instagram_all_range.get(kind))
        return fallback

    def pm(site, key):
        for m in (platforms.get(site) or {}).get("metrics") or []:
            if m.get("key") == key:
                return _num(m.get("value"))
        return None

    def short_note(parts, caveats=()):
        segments = []
        if parts:
            segments.append(", ".join(parts))
        segments.extend(caveats)
        return " · ".join(segments) if segments else "No data"

    def make_tile(key, label, parts, detail, note=None):
        clean = {}
        for name, value in parts.items():
            number = _num(value)
            if number is not None:
                clean[name] = number
        value = sum(clean.values()) if clean else None
        tile = {"key": key, "label": label, "value": value,
                "note": note if note is not None else short_note(clean),
                "detail": detail, "parts": clean}
        if value is None:
            tile["text"] = "No data"
        return tile

    def short_range(start, end):
        if start == end:
            return _label_day(start)
        if start.year == end.year and start.month == end.month:
            return f"{_label_day(start)}-{end.day}"
        return f"{_label_day(start)}-{_label_day(end)}"

    def display_range(start, end):
        if start == end:
            return f"{_label_day(start)}, {start.year}"
        return fmt_range_label(start.isoformat(), end.isoformat())

    ds = parse_date(DATA_START)
    starts = {
        "day": today,
        "week": today - timedelta(days=6),
        "month": today.replace(day=1),
        "year": today.replace(month=1, day=1),
    }
    # No period starts before the first Unseen Faultlines upload.
    starts = {k: max(v, ds) for k, v in starts.items()}
    ranges = {}
    period_headings = {}
    for period, start in starts.items():
        ranges[period] = {"start": start.isoformat(), "end": today.isoformat(),
                          "label": display_range(start, today)}
        period_headings[period] = f"{period.capitalize()} ({short_range(start, today)})"
    ranges["all"] = {"start": None, "end": today.isoformat(), "label": "All time"}
    period_headings["all"] = "All time"

    # LEVEL readings come from both chart-history and the collector's snapshots.
    # A snapshot wins on a duplicate date because it includes the latest collection.
    levels = {site: {} for site, _name in site_names}
    for day, obj in chart_days.items():
        try:
            day = parse_date(day).isoformat()
        except Exception:
            continue
        if not isinstance(obj, dict):
            continue
        for site, _name in site_names:
            value = _num((obj.get(site) or {}).get("subscribers")) if isinstance(obj.get(site), dict) else None
            if value is not None:
                levels[site][day] = value
    for snap in merged_history or []:
        try:
            day = parse_date(snap.get("date")).isoformat()
        except Exception:
            continue
        for site, _name in site_names:
            obj = snap.get(site)
            if not isinstance(obj, dict):
                continue
            key = "subscribers" if site == "youtube" else "followers"
            value = _num(obj.get(key))
            if value is not None:
                levels[site][day] = value

    def latest_level(site, target):
        target = parse_date(target) if isinstance(target, str) else target
        dates = [d for d in levels[site] if parse_date(d) <= target]
        if not dates:
            return None
        day = max(dates)
        return day, levels[site][day]

    # Current all-time followers. Offline Bluesky and CSV platforms can use their
    # latest real saved reading; no reading is fabricated for a new date.
    all_followers = {}
    follower_missing = []
    follower_missing_names = []
    for site, name in site_names:
        value = pm(site, "followers")
        if value is None:
            reading = latest_level(site, today)
            value = reading[1] if reading else None
        if value is None:
            follower_missing.append(f"{name} has no current or saved follower count")
            follower_missing_names.append(name)
        else:
            all_followers[name] = value
    all_follower_note = "All time: " + ", ".join(f"{n} {v}" for n, v in all_followers.items())
    if follower_missing:
        all_follower_note += "; " + "; ".join(follower_missing)
    follower_caveats = []
    if follower_missing_names:
        follower_caveats.append("no follower count: " + ", ".join(follower_missing_names))
    all_followers_tile = make_tile(
        "followers", "Total followers", all_followers, all_follower_note,
        note=short_note(all_followers, follower_caveats))

    # Current all-time views. X supplies impressions; Bluesky has no views metric.
    xr = (x_data or {}).get("recentPosts") if isinstance(x_data, dict) else None
    x_views = sum((_num(p.get("impressions")) or 0) for p in xr) if isinstance(xr, list) else None
    all_view_values = {
        "youtube": pm("youtube", "views"),
        "facebook": pm("facebook", "viewsAll"),
        "instagram": instagram_all_value("views", pm("instagram", "views")),
        "x": x_views,
        "bluesky": None,
        "tiktok": pm("tiktok", "views"),
        "rumble": pm("rumble", "views"),
    }
    all_views = {}
    view_missing = []
    view_missing_names = []
    for site, name in site_names:
        value = all_view_values[site]
        if value is not None:
            all_views[name] = value
        elif site == "bluesky":
            view_missing.append("Bluesky does not share views")
        else:
            view_missing.append(f"{name} has no current views total")
            view_missing_names.append(name)
    all_view_note = "All time, views/impressions: " + ", ".join(
        f"{name} {value}" + (" impressions" if name == "X" else "")
        for name, value in all_views.items())
    if view_missing:
        all_view_note += "; " + "; ".join(view_missing)
    view_caveats = []
    if view_missing_names:
        view_caveats.append("no current total: " + ", ".join(view_missing_names))
    if "Bluesky does not share views" in view_missing:
        view_caveats.append("Bluesky has no views")
    all_views_tile = make_tile(
        "views", "Total views", all_views, all_view_note,
        note=short_note(all_views, view_caveats))

    # All-time post totals use each platform's current total, including platforms
    # whose recent-post list is unavailable offline (Bluesky uses saved history).
    def saved_post_count(site):
        key_options = ("videos", "posts") if site in ("youtube", "tiktok", "rumble") else ("posts",)
        snapshots = []
        for snap in merged_history or []:
            try:
                day = parse_date(snap.get("date"))
            except Exception:
                continue
            if day <= today and isinstance(snap.get(site), dict):
                snapshots.append((day, snap[site]))
        for _day, obj in sorted(snapshots, key=lambda item: item[0], reverse=True):
            for key in key_options:
                value = _num(obj.get(key))
                if value is not None:
                    return value
        return None

    all_posts = {}
    post_missing = []
    post_missing_names = []
    for site, name in site_names:
        metric_key = "videos" if site in ("youtube", "tiktok", "rumble") else "posts"
        value = pm(site, metric_key)
        if value is None:
            value = saved_post_count(site)
        if value is None:
            post_missing.append(f"{name} has no current post/video total")
            post_missing_names.append(name)
        else:
            all_posts[name] = value
    all_post_note = "All time: " + ", ".join(f"{n} {v}" for n, v in all_posts.items())
    if post_missing:
        all_post_note += "; " + "; ".join(post_missing)
    post_caveats = []
    if post_missing_names:
        post_caveats.append("no post total: " + ", ".join(post_missing_names))
    all_posts_tile = make_tile(
        "posts", "Total posts", all_posts, all_post_note,
        note=short_note(all_posts, post_caveats))

    def sum_items(items, field):
        if not isinstance(items, list):
            return None
        total = 0
        seen = False
        for item in items:
            if not isinstance(item, dict):
                return None
            value = _num(item.get(field))
            if value is None:
                return None
            total += value
            seen = True
        return total if seen or not items else None

    def current_engagement(site, kind):
        if site == "youtube":
            if kind == "shares":
                return _num(yt_shares.get("shares")) if isinstance(yt_shares, dict) else None
            return _num(((yt_page or {}).get("totals") or {}).get(kind))
        if site == "x":
            if not isinstance(xr, list):
                return None
            if kind == "shares":
                reposts = sum_items(xr, "reposts")
                quotes = sum_items(xr, "quotes")
                return reposts + quotes if reposts is not None and quotes is not None else None
            field = {"likes": "likes", "comments": "replies"}[kind]
            return sum_items(xr, field)
        if site == "instagram":
            if kind == "likes" and has_instagram_all("likes"):
                return instagram_all_value("likes")
            if not ig.get("available"):
                return None
            if kind in ("likes", "comments"):
                value = _num((ig.get("totals") or {}).get(kind))
                if value is not None:
                    return value
            field = {"likes": "likes", "comments": "comments", "shares": "shares"}[kind]
            return sum_items(ig.get("reels"), field)
        if site == "facebook":
            posts = fb.get("posts")
            if not fb.get("available") or not (fb.get("postStats") or {}).get("available"):
                return None
            field = {"likes": "reactions", "comments": "comments", "shares": "shares"}[kind]
            return sum_items(posts, field)
        if site == "bluesky":
            if not bluesky_ok or not isinstance(bsky_posts, list):
                return None
            field = {"likes": "likes", "comments": "replies", "shares": "reposts"}[kind]
            return sum_items(bsky_posts, field)
        return pm(site, kind)

    all_engagement_tiles = {}
    all_engagement_values = {}
    for key, label in (("likes", "Total likes"),
                       ("comments", "Total comments and replies"),
                       ("shares", "Total shares and reposts")):
        parts = {}
        missing = []
        missing_names = []
        for site, name in site_names:
            value = current_engagement(site, key)
            all_engagement_values[(site, key)] = value
            if value is not None:
                parts[name] = value
            elif site == "bluesky" and not bluesky_ok:
                missing.append("Bluesky current post totals are unavailable offline")
                missing_names.append(name)
            elif site == "youtube" and key == "shares":
                missing.append("YouTube has no shares total in the source data")
                missing_names.append(name)
            elif site == "rumble" and key == "shares":
                missing.append("Rumble shares are blank")
                missing_names.append(name)
            else:
                missing.append(f"{name} has no current {key} total")
                missing_names.append(name)
        note = "All time: " + ", ".join(f"{n} {v}" for n, v in parts.items())
        if key == "likes" and "Facebook" in parts:
            note += " (Facebook counts reactions as likes)"
        if missing:
            note += "; " + "; ".join(missing)
        caveats = []
        if missing_names:
            caveats.append(f"no current {key} total: " + ", ".join(missing_names))
        all_engagement_tiles[key] = make_tile(
            key, label, parts, note, note=short_note(parts, caveats))

    # FLOW readings are strictly the stored per-day values in chart-history.
    daily = {"views": {site: [] for site, _name in site_names},
             "likes": {site: [] for site, _name in site_names}}
    for day, obj in chart_days.items():
        try:
            parsed_day = parse_date(day)
        except Exception:
            continue
        if not isinstance(obj, dict):
            continue
        for site, _name in site_names:
            site_obj = obj.get(site)
            if not isinstance(site_obj, dict):
                continue
            for kind in ("views", "likes"):
                value = _num(site_obj.get(kind))
                if value is not None:
                    daily[kind][site].append((parsed_day, value))
    for kind in daily:
        for site in daily[kind]:
            daily[kind][site].sort(key=lambda item: item[0])

    # Instagram's stored daily rows are not reliable range totals. Only the
    # optional, explicitly saved range totals may contribute to these windows.
    def daily_tile(period, kind):
        start = parse_date(ranges[period]["start"])
        end = parse_date(ranges[period]["end"])
        parts = {}
        included = []
        excluded = []
        no_daily_names = []
        instagram_missing = False
        for site, name in site_names:
            if site == "bluesky" and kind == "views":
                excluded.append("Bluesky does not share views")
                continue
            if site == "instagram":
                saved = instagram_ranges.get(period)
                value = _num(saved.get(kind)) if isinstance(saved, dict) else None
                if value is None:
                    excluded.append("Instagram: no range total saved")
                    instagram_missing = True
                else:
                    parts[name] = value
                    included.append(f"Instagram {value} (saved {period} range total)")
                continue
            if site in ("tiktok", "rumble"):
                excluded.append(f"no daily {kind} history for {name}")
                no_daily_names.append(name)
                continue
            entries = [(day, value) for day, value in daily[kind][site] if start <= day <= end]
            if entries:
                value = sum(v for _day, v in entries)
                parts[name] = value
                through = max(day for day, _value in entries)
                suffix = " impressions" if site == "x" and kind == "views" else ""
                included.append(f"{name} {value}{suffix} (through {_label_day(through)})")
            elif daily[kind][site]:
                latest_day = max(day for day, _value in daily[kind][site] if day <= end) if any(day <= end for day, _value in daily[kind][site]) else None
                lag = f" (latest {_label_day(latest_day)})" if latest_day else ""
                excluded.append(f"{name} has no daily {kind} in this period{lag}")
                no_daily_names.append(name)
            else:
                excluded.append(f"no daily {kind} history for {name}")
                no_daily_names.append(name)
        metric_label = "views/impressions" if kind == "views" else "likes"
        note = f"{period_headings[period]}, daily {metric_label}: "
        note += ", ".join(included) if included else "No platform has dated data"
        if excluded:
            note += "; " + "; ".join(excluded)
        caveats = []
        if instagram_missing:
            caveats.append("Instagram: no range total saved")
        if no_daily_names:
            caveats.append("no daily data: " + ", ".join(no_daily_names))
        if kind == "views":
            caveats.append("Bluesky has no views")
        label = "Total views" if kind == "views" else "Total likes"
        return make_tile(kind, label, parts, note, note=short_note(parts, caveats))

    # Dated publish lists for period post counts. None means that the platform's
    # dated list is unavailable, not that it published zero posts.
    post_sources = {
        "youtube": ((yt_page or {}).get("videos") if isinstance((yt_page or {}).get("videos"), list) else None, "pub"),
        "facebook": (fb.get("posts") if fb.get("available") and isinstance(fb.get("posts"), list) else None, "at"),
        "instagram": (ig.get("reels") if ig.get("available") and isinstance(ig.get("reels"), list) else None, "at"),
        "x": (xr if isinstance(xr, list) else None, "at"),
        "bluesky": (bsky_posts if bluesky_ok and isinstance(bsky_posts, list) else None, "at"),
        "tiktok": ((platform_videos or {}).get("tiktok") if (platforms.get("tiktok") or {}).get("status") == "ok" and isinstance((platform_videos or {}).get("tiktok"), list) else None, "published"),
        "rumble": ((platform_videos or {}).get("rumble") if (platforms.get("rumble") or {}).get("status") == "ok" and isinstance((platform_videos or {}).get("rumble"), list) else None, "published"),
    }

    def published_tile(period):
        start = parse_date(ranges[period]["start"])
        end = parse_date(ranges[period]["end"])
        parts = {}
        included = []
        excluded = []
        undated = []
        no_publish_names = []
        undated_names = []
        for site, name in site_names:
            items, date_key = post_sources[site]
            if items is None:
                excluded.append(f"{name} has no dated publish list")
                no_publish_names.append(name)
                continue
            count = 0
            missing_dates = 0
            for item in items:
                day = _denver_day(item.get(date_key)) if isinstance(item, dict) else None
                if day is None:
                    missing_dates += 1
                elif start <= day <= end:
                    count += 1
            parts[name] = count
            included.append(f"{name} {count}")
            if missing_dates:
                undated.append(f"{missing_dates} {name} item(s) without publish dates were excluded")
                undated_names.append(name)
        note = f"{period_headings[period]}, published: " + (", ".join(included) if included else "No dated publish lists")
        if excluded:
            note += "; " + "; ".join(excluded)
        if undated:
            note += "; " + "; ".join(undated)
        caveats = []
        if no_publish_names:
            caveats.append("no publish list: " + ", ".join(no_publish_names))
        if undated_names:
            caveats.append("undated items: " + ", ".join(undated_names))
        return make_tile("posts", "Total posts", parts, note, note=short_note(parts, caveats))

    def followers_gained_tile(period):
        start = parse_date(ranges[period]["start"])
        end = parse_date(ranges[period]["end"])
        baseline_day = start - timedelta(days=1)
        if baseline_day < parse_date(DATA_START):
            # Year/All-time windows begin before the first UF upload: measure from the first upload day itself.
            baseline_day = parse_date(DATA_START)
        parts = {}
        included = []
        excluded = []
        no_earlier_names = []
        no_recent_names = []
        for site, name in site_names:
            baseline = latest_level(site, baseline_day)
            latest = latest_level(site, end)
            if baseline is None:
                excluded.append(f"{name} excluded: no recorded count on or before {_label_day(baseline_day)}")
                no_earlier_names.append(name)
            elif latest is None:
                excluded.append(f"{name} excluded: no recorded count on or before {_label_day(end)}")
                no_recent_names.append(name)
            elif parse_date(latest[0]) <= baseline_day:
                # The newest reading is from before the period started; do not treat it as a reading inside the period.
                excluded.append(f"{name} excluded: no new follower count recorded in this period (latest {fmt_date_label(latest[0])})")
                no_recent_names.append(name)
            else:
                gained = latest[1] - baseline[1]
                parts[name] = gained
                included.append(
                    f"{name} {gained:+g} ({fmt_date_label(baseline[0])}: {baseline[1]}; "
                    f"{fmt_date_label(latest[0])}: {latest[1]})")
        note = f"{period_headings[period]}, followers gained: "
        note += ", ".join(included) if included else "No platform has both baseline and ending counts"
        if excluded:
            note += "; " + "; ".join(excluded)
        caveats = []
        if no_earlier_names:
            caveats.append("no earlier count: " + ", ".join(no_earlier_names))
        if no_recent_names:
            caveats.append("no new count: " + ", ".join(no_recent_names))
        return make_tile("followers", "Followers gained", parts, note, note=short_note(parts, caveats))

    # Current-year totals are cumulative when all known posts are from this
    # year. A platform with an older dated post retains its daily-sum method.
    pre_year_sites = set()
    year_start = parse_date(ranges["year"]["start"])
    year_end = parse_date(ranges["year"]["end"])
    for site, _name in site_names:
        items, date_key = post_sources[site]
        if not isinstance(items, list):
            continue
        for item in items:
            day = _denver_day(item.get(date_key)) if isinstance(item, dict) else None
            if day is not None and day < year_start:
                pre_year_sites.add(site)
                break

    def year_cumulative_tile(kind):
        all_tile = all_views_tile if kind == "views" else all_engagement_tiles["likes"]
        all_values = all_view_values if kind == "views" else {
            site: all_engagement_values.get((site, "likes")) for site, _name in site_names
        }
        parts = {}
        included = []
        excluded = []
        daily_fallback_names = []
        no_daily_names = []
        no_current_names = []
        for site, name in site_names:
            if site == "bluesky" and kind == "views":
                excluded.append("Bluesky does not share views")
                continue
            if site == "instagram" and has_instagram_all(kind):
                value = all_values.get(site)
                if value is not None:
                    parts[name] = value
                    included.append(f"{name} {value} (saved all range total)")
                else:
                    excluded.append(f"{name} has no saved all-range {kind} total")
                    no_current_names.append(name)
                continue
            if site in pre_year_sites:
                entries = [(day, value) for day, value in daily[kind][site]
                           if year_start <= day <= year_end]
                if entries:
                    value = sum(value for _day, value in entries)
                    parts[name] = value
                    included.append(
                        f"{name} {value} (daily sum; has posts before {fmt_date_label(year_start)})")
                    daily_fallback_names.append(name)
                else:
                    excluded.append(
                        f"{name} has posts before {fmt_date_label(year_start)} but no daily {kind} in Year")
                    no_daily_names.append(name)
                continue
            value = all_values.get(site)
            if value is not None:
                parts[name] = value
                suffix = " impressions" if site == "x" and kind == "views" else ""
                included.append(f"{name} {value}{suffix} (current cumulative total)")
            else:
                excluded.append(f"{name} has no current {kind} total")
                no_current_names.append(name)
        metric_label = "views/impressions" if kind == "views" else "likes"
        detail = f"Year, {metric_label} (current cumulative totals except pre-year platforms): "
        detail += ", ".join(included) if included else "No platform has a current total"
        detail += ("; the 2012-2015 YouTube channel history is not added"
                   if kind == "views" else "")
        if excluded:
            detail += "; " + "; ".join(excluded)
        caveats = []
        if no_current_names:
            caveats.append("no current total: " + ", ".join(no_current_names))
        if no_daily_names:
            caveats.append("no daily data: " + ", ".join(no_daily_names))
        if daily_fallback_names:
            caveats.append("daily sum (pre-year posts): " + ", ".join(daily_fallback_names))
        if kind == "views":
            caveats.append("Bluesky has no views")
        label = "Total views" if kind == "views" else "Total likes"
        # With no pre-year posts this is exactly the All time tile's short note.
        note = all_tile["note"] if not pre_year_sites else short_note(parts, caveats)
        return make_tile(kind, label, parts, detail, note=note)

    def year_engagement_tile(kind):
        # Every post on every platform is from the current year, so the year's comments/shares
        # equal the current all-time totals (there is no dated comment/share history).
        base = dict(all_engagement_tiles[kind])
        base["detail"] = period_headings["year"] + ", current totals; every post is from this year. " + str(base.get("detail") or base.get("note") or "")
        return base

    year_views_tile = year_cumulative_tile("views")
    year_likes_tile = year_cumulative_tile("likes")

    all_tiles_by_key = {
        "followers": all_followers_tile,
        "views": all_views_tile,
        "posts": all_posts_tile,
        **all_engagement_tiles,
    }
    tile_order = ("followers", "views", "posts", "likes", "comments", "shares")
    periods = {}
    for period in ("day", "week", "month", "year", "all"):
        if period == "all":
            tiles_by_key = all_tiles_by_key
        else:
            comments_note = (f"{period_headings[period]}: no dated comment/reply history for "
                             + ", ".join(name for _site, name in site_names)
                             + "; current totals cannot be allocated to this period")
            shares_note = (f"{period_headings[period]}: no dated share/repost history for "
                           + ", ".join(name for _site, name in site_names)
                           + "; current totals cannot be allocated to this period")
            no_dated_note = "no dated data: " + ", ".join(name for _site, name in site_names)
            tiles_by_key = {
                "followers": followers_gained_tile(period),
                "views": year_views_tile if period == "year" else daily_tile(period, "views"),
                "posts": published_tile(period),
                "likes": year_likes_tile if period == "year" else daily_tile(period, "likes"),
                "comments": year_engagement_tile("comments") if period == "year" else make_tile("comments", "Total comments and replies", {}, comments_note, note=no_dated_note),
                "shares": year_engagement_tile("shares") if period == "year" else make_tile("shares", "Total shares and reposts", {}, shares_note, note=no_dated_note),
            }
        cards = {site: {} for site, _name in site_names}
        for site, name in site_names:
            for kind in ("followers", "views", "likes", "posts"):
                cards[site][kind] = tiles_by_key[kind]["parts"].get(name)
        periods[period] = {
            "range": ranges[period],
            "tiles": [tiles_by_key[key] for key in tile_order],
            "cards": cards,
        }
    return periods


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
    period_range_totals, _ = safe_load(
        history_path.parent / "period-range-totals.json", "period-range-totals.json")
    yt_shares, _ = safe_load(history_path.parent / "yt-shares.json", "yt-shares.json")
    web_analytics, _ = safe_load(history_path.parent / "web-analytics.json", "web-analytics.json")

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
        fb_live["breakdown"], _bd_err = fetch_fb_breakdown()

    youtube_platform, episodes, upcoming, _ = build_youtube(yt_page, yt_history, prelim_history, social_latest, yt_shares)
    facebook_platform = build_facebook(social_latest, prelim_history, chart_history, args.offline, fb_live)
    instagram_platform = build_instagram(social_latest, prelim_history, period_range_totals)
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
    merged = [h for h in merged if str(h.get("date", ""))[:10] >= DATA_START]  # hard start: first UF upload

    # Recompute metrics with final merged history (so change7/30 use full history incl. today)
    youtube_platform, episodes, upcoming, _ = build_youtube(yt_page, yt_history, merged, social_latest, yt_shares)
    facebook_platform = build_facebook(social_latest, merged, chart_history, args.offline, fb_live)
    instagram_platform = build_instagram(social_latest, merged, period_range_totals)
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

    today_snap = build_today_snapshot(platforms)
    merged = merge_history(existing_snapshots, yt_hist_entries, fb_ig_history, today_snap, platform_days)
    merged = [h for h in merged if str(h.get("date", ""))[:10] >= DATA_START]  # hard start: first UF upload

    periods = build_periods(
        platforms, merged, chart_history, yt_page, social_latest, x_data,
        bsky_posts, bluesky_platform.get("status") == "ok", platform_videos,
        period_range_totals=period_range_totals,
        yt_shares=yt_shares,
    )
    # Keep the legacy key usable for older consumers, but with the same six
    # whole-platform tiles as All time. The frontend reads periods directly.
    overview = {"tiles": periods["all"]["tiles"]}
    # Remove internal Facebook error details before writing public dashboard data.
    for p in platforms.values():
        if isinstance(p, dict):
            p.pop("_fbViewsError", None)

    website = {"available": False}
    if isinstance(web_analytics, dict) and web_analytics:
        website = dict(web_analytics)
        website["available"] = True

    now = datetime.now(DENVER)
    stats = {
        "overview": overview,
        "periods": periods,
        "generatedAt": now.isoformat(),
        "generatedLabel": generated_label(now),
        "platforms": platforms,
        "website": website,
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



