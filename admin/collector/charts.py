#!/usr/bin/env python3
"""Build web/data/charts.json for the UF admin dashboard.

Stdlib only. Never prints or writes tokens or emails.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import sys
import urllib.request
import urllib.error
import urllib.parse
import re
from typing import Any

SITES = [
    {"key": "youtube", "name": "YouTube", "color": "#E89B2D"},
    {"key": "x", "name": "X", "color": "#F2F4F7"},
    {"key": "facebook", "name": "Facebook", "color": "#5B8DEF"},
    {"key": "instagram", "name": "Instagram", "color": "#E86AA6"},
    {"key": "bluesky", "name": "Bluesky", "color": "#6EC6E8"},
    {"key": "tiktok", "name": "TikTok", "color": "#4FD1C5"},
    {"key": "rumble", "name": "Rumble", "color": "#9BD35A"},
]
SITE_KEYS = [s["key"] for s in SITES]
METRICS = {
    "views": {"label": "Views", "kind": "flow"},
    "subscribers": {"label": "Subscribers / followers", "kind": "level"},
    "likes": {"label": "Likes", "kind": "flow"},
}
YT_CHANNEL_START = "2012-05-17"
DATA_START = "2026-11-20"  # first Unseen Faultlines YouTube upload; admin data never starts earlier
IG_VIEWS_START = "2026-11-20"
BSKY_ACTOR = "unseenfaultlines.com"
BSKY_PUBLIC = "https://public.api.bsky.app/xrpc"
FB_PAGE_ID = "1472921539235790"
FB_TOKEN_PATH = "/workspace/unseen-faultlines/automation/secrets/fb_page_token"


def read_json(path: str) -> Any:
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def write_json(path: str, data: Any) -> None:
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="\n") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
        f.write("\n")
    os.replace(tmp, path)


def safe_int(v: Any) -> int | None:
    if v is None or isinstance(v, bool):
        return None
    try:
        return int(v)
    except (TypeError, ValueError):
        return None


def iso_today() -> str:
    return dt.date.today().isoformat()


def parse_date(s: str) -> dt.date | None:
    try:
        return dt.date.fromisoformat(str(s)[:10])
    except Exception:
        return None


def date_range(start: dt.date, end: dt.date):
    d = start
    while d <= end:
        yield d
        d += dt.timedelta(days=1)


def ensure_day(store: dict, date: str) -> dict:
    days = store.setdefault("days", {})
    day = days.setdefault(date, {})
    return day


def ensure_site(day: dict, site: str) -> dict:
    return day.setdefault(site, {})


def set_metric(store: dict, date: str, site: str, metric: str, value: int | None) -> None:
    if value is None:
        return
    day = ensure_day(store, date)
    siteobj = ensure_site(day, site)
    siteobj[metric] = int(value)


def has_metric(store: dict, date: str, site: str, metric: str) -> bool:
    return metric in store.get("days", {}).get(date, {}).get(site, {})


def get_metric(store: dict, date: str, site: str, metric: str) -> int | None:
    v = store.get("days", {}).get(date, {}).get(site, {}).get(metric)
    return safe_int(v) if v is not None else None


def merge_store(dst: dict, src: dict) -> None:
    # merge src into dst without overwriting existing values unless src provides them
    for date, day in (src.get("days") or {}).items():
        if not isinstance(day, dict):
            continue
        dday = ensure_day(dst, date)
        for site, metrics in day.items():
            if not isinstance(metrics, dict):
                continue
            dsite = ensure_site(dday, site)
            for k, v in metrics.items():
                if k in ("views", "likes", "subscribers") and v is not None and not isinstance(v, bool):
                    try:
                        dsite[k] = int(v)
                    except (TypeError, ValueError):
                        pass


def load_history(path: str) -> dict:
    if os.path.exists(path):
        try:
            data = read_json(path)
            if isinstance(data, dict) and isinstance(data.get("days"), dict):
                data.setdefault("schema", 1)
                data.setdefault("meta", {})
                return data
        except Exception:
            pass
    return {"schema": 1, "days": {}, "meta": {}}


def load_admin_history(path: str) -> list:
    if not path or not os.path.exists(path):
        return []
    try:
        data = read_json(path)
        snaps = data.get("snapshots") if isinstance(data, dict) else None
        return snaps if isinstance(snaps, list) else []
    except Exception:
        return []


def load_yt_history(analytics_dir: str) -> dict:
    path = os.path.join(analytics_dir, "yt-history.json")
    if not os.path.exists(path):
        return {}
    try:
        data = read_json(path)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def load_social_history(analytics_dir: str) -> list:
    path = os.path.join(analytics_dir, "social-history.json")
    if not os.path.exists(path):
        return []
    try:
        data = read_json(path)
        snaps = data.get("snapshots") if isinstance(data, dict) else None
        return snaps if isinstance(snaps, list) else []
    except Exception:
        return []


def fetch_yt_analytics_rows(today: str) -> list | None:
    # Uses the real box paths per spec. Returns rows or None on failure.
    try:
        automation = "/workspace/unseen-faultlines/automation"
        if automation not in sys.path:
            sys.path.insert(0, automation)
        import analytics_auth as A  # type: ignore

        ya = A._ya_client(A.get_credentials(interactive=False))
        resp = (
            ya.reports()
            .query(
                ids="channel==MINE",
                startDate="2005-01-01",
                endDate=today,
                metrics="views,likes,subscribersGained,subscribersLost",
                dimensions="day",
                sort="day",
            )
            .execute()
        )
        rows = resp.get("rows")
        return rows if isinstance(rows, list) else []
    except Exception:
        return None


def apply_yt_analytics(store: dict, rows: list) -> None:
    # rows: [date, views, likes, subsGained, subsLost]
    running = 0
    for row in rows:
        if not isinstance(row, (list, tuple)) or len(row) < 5:
            continue
        date = str(row[0])[:10]
        d = parse_date(date)
        if not d or date < YT_CHANNEL_START:
            continue
        views = safe_int(row[1])
        likes = safe_int(row[2])
        gained = safe_int(row[3]) or 0
        lost = safe_int(row[4]) or 0
        running += gained - lost
        if views is not None:
            set_metric(store, date, "youtube", "views", views)
        if likes is not None:
            set_metric(store, date, "youtube", "likes", likes)
        set_metric(store, date, "youtube", "subscribers", running)


def apply_yt_analytics_fallback(store: dict, analytics_dir: str) -> bool:
    # Fallback: yt-history.json analytics.daily (views only) OR yt-analytics-daily.json
    # The spec mentions /workspace/unseen-faultlines/analytics/yt-history.json analytics.daily
    # but sample input also has yt-analytics-daily.json (list rows). Support both.
    # Try yt-history.json analytics.daily first.
    yt = load_yt_history(analytics_dir)
    daily = yt.get("analytics", {}).get("daily") if isinstance(yt.get("analytics"), dict) else None
    used = False
    if isinstance(daily, list):
        for row in daily:
            if not isinstance(row, (list, tuple)) or len(row) < 2:
                continue
            date = str(row[0])[:10]
            if date < YT_CHANNEL_START:
                continue
            views = safe_int(row[1])
            if views is not None:
                set_metric(store, date, "youtube", "views", views)
                used = True
    # also try yt-analytics-daily.json in analytics_dir (sample format)
    p2 = os.path.join(analytics_dir, "yt-analytics-daily.json")
    if os.path.exists(p2):
        try:
            rows = read_json(p2)
            if isinstance(rows, list):
                for row in rows:
                    if not isinstance(row, (list, tuple)) or len(row) < 2:
                        continue
                    date = str(row[0])[:10]
                    if date < YT_CHANNEL_START:
                        continue
                    views = safe_int(row[1])
                    if views is not None:
                        set_metric(store, date, "youtube", "views", views)
                        used = True
        except Exception:
            pass
    return used
def apply_yt_snapshots(store: dict, yt_history: dict, admin_snaps: list) -> None:
    # yt-history.json snapshots: channel.subs override/extend running total on dates where snapshot exists
    for snap in yt_history.get("snapshots") or []:
        if not isinstance(snap, dict):
            continue
        date = str(snap.get("date", ""))[:10]
        if not parse_date(date):
            continue
        channel = snap.get("channel") or {}
        subs = safe_int(channel.get("subs"))
        if subs is not None:
            set_metric(store, date, "youtube", "subscribers", subs)
    # admin history snapshots
    for snap in admin_snaps:
        if not isinstance(snap, dict):
            continue
        date = str(snap.get("date", ""))[:10]
        if not parse_date(date):
            continue
        yt = snap.get("youtube") or {}
        subs = safe_int(yt.get("subscribers"))
        if subs is not None:
            set_metric(store, date, "youtube", "subscribers", subs)


def apply_social_history(store: dict, social_snaps: list, admin_snaps: list) -> None:
    for snap in social_snaps:
        if not isinstance(snap, dict):
            continue
        date = str(snap.get("date", ""))[:10]
        if not parse_date(date):
            continue
        fb = safe_int(snap.get("fb"))
        ig = safe_int(snap.get("ig"))
        if fb is not None:
            set_metric(store, date, "facebook", "subscribers", fb)
        if ig is not None:
            set_metric(store, date, "instagram", "subscribers", ig)
    for snap in admin_snaps:
        if not isinstance(snap, dict):
            continue
        date = str(snap.get("date", ""))[:10]
        if not parse_date(date):
            continue
        fb = snap.get("facebook") or {}
        ig = snap.get("instagram") or {}
        bsky = snap.get("bluesky") or {}
        fb_f = safe_int(fb.get("followers"))
        ig_f = safe_int(ig.get("followers"))
        bsky_f = safe_int(bsky.get("followers"))
        if fb_f is not None:
            set_metric(store, date, "facebook", "subscribers", fb_f)
        if ig_f is not None:
            set_metric(store, date, "instagram", "subscribers", ig_f)
        if bsky_f is not None:
            set_metric(store, date, "bluesky", "subscribers", bsky_f)
        # Admin history may carry IG views (lifetime/aggregate) not per-day; do NOT
        # fabricate per-day views. Only use explicit per-day fields if present.
        # (none in schema)


def http_get_json(url: str, timeout: int = 20) -> Any:
    req = urllib.request.Request(url, headers={"User-Agent": "uf-charts/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def redact_url_secret(text: str) -> str:
    # Never leak access tokens in notes/logs.
    if not text:
        return text
    return re.sub(r"(access_token=)[^&\s]+", r"\1REDACTED", str(text))


def pt_day_bounds(date: dt.date) -> tuple[int, int]:
    # America/Los_Angeles day boundaries. Use zoneinfo if available; else fixed -08:00/-07:00
    # approximation is risky. Python 3.9+ has zoneinfo; use it.
    try:
        from zoneinfo import ZoneInfo  # type: ignore

        tz = ZoneInfo("America/Los_Angeles")
        start = dt.datetime(date.year, date.month, date.day, 0, 0, 0, tzinfo=tz)
        end = start + dt.timedelta(days=1)
        return int(start.timestamp()), int(end.timestamp())
    except Exception:
        # Fallback: assume UTC-8 (PST) which is close; better than nothing.
        # This only used when zoneinfo unavailable.
        start = dt.datetime(date.year, date.month, date.day, 0, 0, 0, tzinfo=dt.timezone(dt.timedelta(hours=-8)))
        end = start + dt.timedelta(days=1)
        return int(start.timestamp()), int(end.timestamp())


def fb_end_time_to_day(end_time: str) -> str | None:
    # end_time like "2026-12-13T08:00:00+0000" = midnight America/Los_Angeles at END of day,
    # so the day is (end_time in America/Los_Angeles date) minus 1 day.
    if not end_time:
        return None
    try:
        s = str(end_time).strip()
        # Python fromisoformat doesn't accept +0000; normalize to +00:00
        if len(s) >= 5 and (s[-5] in "+-") and s[-3] != ":":
            s = s[:-2] + ":" + s[-2:]
        t = dt.datetime.fromisoformat(s.replace("Z", "+00:00"))
        try:
            from zoneinfo import ZoneInfo  # type: ignore
            tz = ZoneInfo("America/Los_Angeles")
        except Exception:
            tz = dt.timezone(dt.timedelta(hours=-8))
        local = t.astimezone(tz)
        day = (local.date() - dt.timedelta(days=1)).isoformat()
        return day
    except Exception:
        return None


def _load_fb_page_token() -> str | None:
    # Per spec: read via uf_fb_post.require_page_token(). Fallback to token file path.
    try:
        automation = "/workspace/unseen-faultlines/automation"
        if automation not in sys.path:
            sys.path.insert(0, automation)
        import uf_fb_post as FB  # type: ignore
        tok = FB.require_page_token()
        if tok:
            return str(tok).strip()
    except Exception:
        pass
    try:
        if os.path.exists(FB_TOKEN_PATH):
            with open(FB_TOKEN_PATH, "r", encoding="utf-8") as f:
                tok = f.read().strip()
            return tok or None
    except Exception:
        pass
    return None


def utc_day_bounds(date: dt.date) -> tuple[int, int]:
    # Instagram insights count UTC days, unlike Facebook's Pacific-day insights.
    start = dt.datetime(date.year, date.month, date.day, 0, 0, 0, tzinfo=dt.timezone.utc)
    end = start + dt.timedelta(days=1)
    return int(start.timestamp()), int(end.timestamp())


def fetch_ig_day_metric(ig_user_id: str, token: str, metric: str, day: dt.date) -> int | None:
    since, until = utc_day_bounds(day)
    base = f"https://graph.facebook.com/v21.0/{urllib.parse.quote(ig_user_id)}/insights"
    params = {
        "metric": metric,
        "period": "day",
        "metric_type": "total_value",
        "since": str(since),
        "until": str(until),
        "access_token": token,
    }
    url = base + "?" + urllib.parse.urlencode(params)
    data = http_get_json(url)
    # shape: {"data":[{"name":"views","period":"day","values":[{"value":N,"end_time":"..."}], "total_value":{"value":N}} ...]}
    items = data.get("data") if isinstance(data, dict) else None
    if not isinstance(items, list):
        return None
    for item in items:
        if not isinstance(item, dict):
            continue
        # prefer total_value.value, then values[0].value
        tv = item.get("total_value")
        if isinstance(tv, dict) and tv.get("value") is not None:
            return safe_int(tv.get("value"))
        vals = item.get("values")
        if isinstance(vals, list) and vals:
            v0 = vals[0]
            if isinstance(v0, dict) and v0.get("value") is not None:
                return safe_int(v0.get("value"))
    return None


def fetch_ig_insights(store: dict, today: dt.date, notes: list[str]) -> None:
    # Per spec: use automation/uf_fb_post.py and uf_ig_post.py for token/id.
    try:
        automation = "/workspace/unseen-faultlines/automation"
        if automation not in sys.path:
            sys.path.insert(0, automation)
        import uf_fb_post as FB  # type: ignore
        import uf_ig_post as IG  # type: ignore

        token = FB.require_page_token()
        acct = IG.load_account()
        ig_user_id = str(acct.get("ig_user_id") or "").strip()
        if not ig_user_id or not token:
            notes.append("Instagram views/likes: missing account or token; cached values only.")
            return
    except Exception:
        notes.append("Instagram views/likes: could not load credentials; cached values only.")
        return

    start = parse_date(IG_VIEWS_START)
    if not start:
        return
    # Cache rule: re-query days not yet stored and last 3 days.
    refresh_from = today - dt.timedelta(days=3)
    for day in date_range(start, today):
        dstr = day.isoformat()
        for metric in ("views", "likes"):
            if day < refresh_from and has_metric(store, dstr, "instagram", metric):
                continue
            try:
                val = fetch_ig_day_metric(ig_user_id, token, metric, day)
            except Exception:
                val = None
            if val is not None:
                set_metric(store, dstr, "instagram", metric, val)
            # if None and we had cached value, keep it (we didn't overwrite)


def fetch_bluesky(store: dict, today: str, notes: list[str]) -> None:
    # Public API, no auth. Store today's followers and today's total likes on our posts.
    try:
        profile_url = BSKY_PUBLIC + "/app.bsky.actor.getProfile?actor=" + urllib.parse.quote(BSKY_ACTOR)
        profile = http_get_json(profile_url)
        followers = safe_int(profile.get("followersCount")) if isinstance(profile, dict) else None
        if followers is not None:
            set_metric(store, today, "bluesky", "subscribers", followers)
    except Exception:
        notes.append("Bluesky followers: fetch failed; kept cached values.")

    # total likes on our posts (author is this account)
    try:
        total_likes = 0
        cursor = None
        pages = 0
        actor = BSKY_ACTOR.lower()
        while pages < 10:
            params = {"actor": BSKY_ACTOR, "limit": "100"}
            if cursor:
                params["cursor"] = cursor
            url = BSKY_PUBLIC + "/app.bsky.feed.getAuthorFeed?" + urllib.parse.urlencode(params)
            data = http_get_json(url)
            feed = data.get("feed") if isinstance(data, dict) else None
            if not isinstance(feed, list) or not feed:
                break
            for item in feed:
                post = (item or {}).get("post") or {}
                author = (post.get("author") or {}).get("handle") or ""
                if str(author).lower() != actor:
                    continue
                lc = safe_int(post.get("likeCount"))
                if lc:
                    total_likes += lc
            cursor = data.get("cursor") if isinstance(data, dict) else None
            pages += 1
            if not cursor:
                break
        # Store today's snapshot of total likes in meta for delta computation
        meta = store.setdefault("meta", {})
        bmeta = meta.setdefault("bluesky", {})
        totals = bmeta.setdefault("likeTotalsByDate", {})
        totals[today] = int(total_likes)
    except Exception:
        notes.append("Bluesky likes: fetch failed; kept cached values.")


def _fb_insights_request(token: str, metric: str, extra: dict[str, str] | None = None) -> dict | None:
    import time as _time
    base = f"https://graph.facebook.com/v21.0/{FB_PAGE_ID}/insights"
    params = {
        "metric": metric,
        "period": "day",
        "access_token": token,
    }
    if extra:
        params.update(extra)
    url = base + "?" + urllib.parse.urlencode(params)
    for attempt in range(4):
        try:
            return http_get_json(url)
        except urllib.error.HTTPError as e:
            if e.code == 429 and attempt < 3:
                _time.sleep(20 * (attempt + 1))
                continue
            raise


def fetch_fb_insights(store: dict, notes: list[str]) -> None:
    token = _load_fb_page_token()
    if not token:
        notes.append("Facebook insights: no page token available; kept cached values.")
        return
    # Since unix of 2026-10-01 00:00 PT. Compute via pt_day_bounds.
    start_day = parse_date("2026-08-01")
    if not start_day:
        return
    since_ts, _ = pt_day_bounds(start_day)
    # Daily metrics
    try:
        data = _fb_insights_request(token, "page_media_view,page_follows,page_actions_post_reactions_total", {"since": str(since_ts)})
        items = (data or {}).get("data") if isinstance(data, dict) else None
        if not isinstance(items, list):
            raise ValueError("unexpected insights response")
        days_seen: list[str] = []
        for item in items:
            if not isinstance(item, dict):
                continue
            name = item.get("name")
            values = item.get("values")
            if not isinstance(values, list):
                continue
            for v in values:
                if not isinstance(v, dict):
                    continue
                day = fb_end_time_to_day(v.get("end_time"))
                if not day:
                    continue
                days_seen.append(day)
                if name == "page_media_view":
                    val = safe_int(v.get("value"))
                    if val is not None:
                        set_metric(store, day, "facebook", "views", val)
                elif name == "page_follows":
                    val = safe_int(v.get("value"))
                    if val is not None:
                        # API lifetime count is the real follower count for that day; API value wins.
                        set_metric(store, day, "facebook", "subscribers", val)
                elif name == "page_actions_post_reactions_total":
                    raw = v.get("value")
                    total = 0
                    if isinstance(raw, dict):
                        for rv in raw.values():
                            n = safe_int(rv)
                            if n:
                                total += n
                    elif isinstance(raw, (int, float)) and not isinstance(raw, bool):
                        total = int(raw)
                    # {} means 0 reactions that day
                    set_metric(store, day, "facebook", "likes", total)
        meta = store.setdefault("meta", {})
        fbmeta = meta.setdefault("facebook", {})
        if days_seen:
            fbmeta["insightsFirstDay"] = min(days_seen)
            fbmeta["insightsLastDay"] = max(days_seen)
    except urllib.error.HTTPError as e:
        msg = f"HTTP {e.code}"
        try:
            err = (json.loads(e.read().decode("utf-8")) or {}).get("error") or {}
            if err.get("message"):
                msg = str(err["message"]) + (f" (code {err.get('code')})" if err.get("code") is not None else "")
        except Exception:
            pass
        notes.append("Facebook insights: fetch failed; kept cached values (" + redact_url_secret(msg) + ").")
    except Exception as e:
        notes.append("Facebook insights: fetch failed; kept cached values (" + redact_url_secret(str(e)) + ").")



def compute_bluesky_daily_likes(store: dict) -> None:
    # Bluesky likes per day = difference between consecutive daily snapshots of the total (only when both exist)
    meta = store.setdefault("meta", {})
    bmeta = meta.setdefault("bluesky", {})
    totals = bmeta.get("likeTotalsByDate") or {}
    if not isinstance(totals, dict):
        return
    # normalize
    items = []
    for k, v in totals.items():
        d = parse_date(k)
        vi = safe_int(v)
        if d and vi is not None:
            items.append((d.isoformat(), vi))
    items.sort()
    for i in range(1, len(items)):
        prev_date, prev_total = items[i - 1]
        cur_date, cur_total = items[i]
        # only when both exist -> they do by construction
        delta = cur_total - prev_total
        # store as flow value for that day (can be negative? unlikely but keep as-is like YT likes rule)
        set_metric(store, cur_date, "bluesky", "likes", delta)


def denver_today() -> str:
    try:
        from zoneinfo import ZoneInfo  # type: ignore

        return dt.datetime.now(ZoneInfo("America/Denver")).date().isoformat()
    except Exception:
        return dt.date.today().isoformat()


def apply_x(store: dict, x_path: str, today: str, notes: list[str]) -> str | None:
    """Record today's X snapshot (followers + per-post cumulative impressions/likes) and
    compute day-over-day changes from consecutive daily snapshots. Never invents history."""
    meta = store.setdefault("meta", {})
    xmeta = meta.setdefault("x", {})
    data = None
    if x_path and os.path.exists(x_path):
        try:
            data = read_json(x_path)
        except Exception:
            data = None
    if isinstance(data, dict):
        profile = data.get("profile") or {}
        followers = safe_int(profile.get("followers"))
        if followers is not None:
            xmeta.setdefault("followersByDate", {})[today] = followers
        posts = data.get("recentPosts")
        if isinstance(posts, list):
            snap = {}
            for post in posts[:100]:
                if not isinstance(post, dict) or post.get("id") is None:
                    continue
                snap[str(post["id"])] = {
                    "views": safe_int(post.get("impressions")),
                    "likes": safe_int(post.get("likes")),
                }
            xmeta.setdefault("postSnapshotsByDate", {})[today] = snap
    else:
        notes.append("X: x-latest.json missing or unreadable this run; kept cached X values.")

    for date, v in (xmeta.get("followersByDate") or {}).items():
        if parse_date(date) and safe_int(v) is not None:
            set_metric(store, date, "x", "subscribers", safe_int(v))

    snaps = xmeta.get("postSnapshotsByDate") or {}
    dates = sorted(d for d in snaps.keys() if parse_date(d))
    for i in range(1, len(dates)):
        prev, cur = snaps[dates[i - 1]] or {}, snaps[dates[i]] or {}
        dv = dl = 0
        for pid, now in cur.items():
            before = prev.get(pid)
            if not isinstance(before, dict) or not isinstance(now, dict):
                continue  # post first seen on this day: counted from the next snapshot on
            for metric, acc in (("views", "dv"), ("likes", "dl")):
                a, b = safe_int(now.get(metric)), safe_int(before.get(metric))
                if a is None or b is None:
                    continue
                if acc == "dv":
                    dv += a - b
                else:
                    dl += a - b
        set_metric(store, dates[i], "x", "views", dv)
        set_metric(store, dates[i], "x", "likes", dl)
    return dates[0] if dates else None


PLATFORM_CSV_BAD_NOTE = re.compile(r"failed|\[not ok\]|no video list was captured|not signed in", re.I)
PLATFORM_CSV_NAMES = {"tiktok": "TikTok", "rumble": "Rumble"}


def _platform_video_key(row: dict) -> str:
    return (
        (row.get("video_id") or "").strip()
        or (row.get("url") or "").strip()
        or (row.get("title") or "").strip()
    )


def apply_platform_csv(store: dict, csv_path: str) -> dict:
    """TikTok / Rumble from analytics/platform-stats.csv (daily read-only stats, about 9 PM MST).

    Same good-run rules as collect.py / platform_page_data.py: drop a run whose account note says the read
    failed; per day and platform keep the latest good run. Followers = account followers (level).
    Views (and Rumble likes) are computed per video against each video's highest previously seen count so
    partial profile scrapes never produce negative dips or double-count reappearing videos. A video seen
    for the first time on day i contributes its views only if it was published on or after the previous
    recorded day (genuinely new upload, not historical backlog); otherwise it establishes a baseline for
    future gains. TikTok likes use the profile's total likes delta clamped at >= 0.
    Returns {platform: first recorded date}.
    """
    import csv as _csv
    first: dict = {}
    if not csv_path or not os.path.exists(csv_path):
        return first
    with open(csv_path, "r", encoding="utf-8", newline="") as f:
        rows = list(_csv.DictReader(f))
    runs: dict = {}
    for r in rows:
        p = (r.get("platform") or "").strip().lower()
        if p not in PLATFORM_CSV_NAMES:
            continue
        runs.setdefault(((r.get("collected_at") or "").strip(), p), []).append(r)
    good: dict = {}
    for key, rs in runs.items():
        acct = [r for r in rs if (r.get("scope") or "") == "account"]
        if any(PLATFORM_CSV_BAD_NOTE.search(r.get("note") or "") for r in acct):
            continue
        good[key] = rs
    per_day: dict = {}
    for key, rs in good.items():
        day = (rs[0].get("date") or key[0][:10]).strip()
        if not parse_date(day):
            continue
        k = (day, key[1])
        if k not in per_day or key[0] > per_day[k][0]:
            per_day[k] = key
    meta = store.setdefault("meta", {})
    totals = meta.setdefault("platformCsvTotals", {})
    videos_meta = meta.setdefault("platformCsvVideos", {})
    for p in PLATFORM_CSV_NAMES:
        days = sorted(d for (d, pp) in per_day if pp == p)
        ptot = totals.setdefault(p, {})
        pvids = videos_meta.setdefault(p, {})
        for d in days:
            rs = good[per_day[(d, p)]]
            fol = None
            for a in rs:
                if (a.get("scope") or "") == "account" and safe_int(a.get("followers")) is not None:
                    fol = safe_int(a.get("followers"))
            if fol is not None:
                set_metric(store, d, p, "subscribers", fol)
            vids = [v for v in rs if (v.get("scope") or "") == "video" and safe_int(v.get("views")) is not None]
            entry = ptot.setdefault(d, {})
            if vids:
                entry["views"] = sum(safe_int(v.get("views")) or 0 for v in vids)
                snap: dict = {}
                for v in vids:
                    vk = _platform_video_key(v)
                    if not vk:
                        continue
                    vv = safe_int(v.get("views"))
                    vl = safe_int(v.get("likes"))
                    pub = (v.get("published") or "").strip()[:10]
                    prev_v = snap.get(vk)
                    if prev_v is None or (vv is not None and (prev_v.get("views") or 0) < vv):
                        snap[vk] = {"views": vv, "likes": vl, "published": pub}
                pvids[d] = snap
            if p == "tiktok":
                al = next((safe_int(a.get("likes")) for a in rs if (a.get("scope") or "") == "account" and safe_int(a.get("likes")) is not None), None)
                if al is not None:
                    entry["likes"] = al
            else:
                likes = [safe_int(v.get("likes")) for v in vids if safe_int(v.get("likes")) is not None]
                if likes:
                    entry["likes"] = sum(likes)

        # Compute per-video daily views (and Rumble per-video daily likes) across recorded days
        vdays = sorted(d for d in pvids if parse_date(d))
        last_views: dict[str, int] = {}
        last_likes: dict[str, int] = {}
        for i, d in enumerate(vdays):
            snap = pvids.get(d) or {}
            if i == 0:
                for vk, info in snap.items():
                    vv = safe_int(info.get("views"))
                    if vv is not None:
                        last_views[vk] = max(0, vv)
                    vl = safe_int(info.get("likes"))
                    if vl is not None:
                        last_likes[vk] = max(0, vl)
                continue
            prev_day = vdays[i - 1]
            dv = 0
            dl = 0
            saw_like = False
            for vk, info in snap.items():
                pub = (info.get("published") or "")[:10]
                is_new_upload = bool(parse_date(pub) and pub >= prev_day)
                vv = safe_int(info.get("views"))
                if vv is not None:
                    vv = max(0, vv)
                    if vk in last_views:
                        if vv > last_views[vk]:
                            dv += vv - last_views[vk]
                            last_views[vk] = vv
                    else:
                        if is_new_upload:
                            dv += vv
                        last_views[vk] = vv
                if p != "tiktok":
                    vl = safe_int(info.get("likes"))
                    if vl is not None:
                        saw_like = True
                        vl = max(0, vl)
                        if vk in last_likes:
                            if vl > last_likes[vk]:
                                dl += vl - last_likes[vk]
                                last_likes[vk] = vl
                        else:
                            if is_new_upload:
                                dl += vl
                            last_likes[vk] = vl
            set_metric(store, d, p, "views", dv)
            if p != "tiktok" and saw_like:
                set_metric(store, d, p, "likes", dl)

        # TikTok daily likes from profile total (clamped >= 0)
        rec = sorted(d for d in ptot if parse_date(d))
        if p == "tiktok":
            for i in range(1, len(rec)):
                prev, cur = ptot[rec[i - 1]] or {}, ptot[rec[i]] or {}
                a, b = safe_int(prev.get("likes")), safe_int(cur.get("likes"))
                if a is not None and b is not None:
                    set_metric(store, rec[i], p, "likes", max(0, b - a))

        all_d = days + rec + vdays
        if all_d:
            first[p] = min(all_d)
    return first


def build_notes(store: dict, admin_snaps: list, social_snaps: list, yt_fallback_used: bool, yt_api_ok: bool, offline: bool, x_notes: list | None = None) -> dict:
    notes = {k: [] for k in METRICS}
    # Views
    if yt_api_ok:
        notes["views"].append("YouTube: daily views from YouTube Analytics, from the first Unseen Faultlines upload (Nov 20, 2026) onward.")
    elif yt_fallback_used:
        notes["views"].append("YouTube: daily views from saved analytics history (Analytics API unavailable).")
    else:
        notes["views"].append("YouTube: no daily view data available in this run.")
    # Instagram views
    ig_dates = [d for d, day in (store.get("days") or {}).items() if "views" in (day.get("instagram") or {})]
    if ig_dates:
        notes["views"].append(f"Instagram: daily views from Graph API insights, stored from Nov 20, 2026 ({IG_VIEWS_START}) onward (UTC days).")
    else:
        notes["views"].append("Instagram: daily views not available yet (needs Graph API insights).")
    fb_view_dates = sorted(d for d, day in (store.get("days") or {}).items() if "views" in (day.get("facebook") or {}))
    fbmeta = ((store.get("meta") or {}).get("facebook") or {})
    last_fb = fbmeta.get("insightsLastDay") or (fb_view_dates[-1] if fb_view_dates else None)
    if fb_view_dates:
        msg = "Facebook: daily Facebook views (page_media_view) from Graph API Page insights, days in Pacific time"
        if last_fb:
            msg += f"; latest day available is {last_fb}."
        else:
            msg += "."
        notes["views"].append(msg)
    else:
        notes["views"].append("Facebook: daily Facebook views (page_media_view) from Graph API Page insights, days in Pacific time; not available yet in this run.")
    notes["views"].append("Bluesky: daily views not available from public API; left as no data.")

    # Subscribers
    notes["subscribers"].append("YouTube: subscriber count rebuilt from YouTube Analytics daily subscribers gained and lost counted from the channel start (it matches the recorded counts); shown from the first Unseen Faultlines upload (Nov 20, 2026).")
    fb_dates = sorted(d for d, day in (store.get("days") or {}).items() if "subscribers" in (day.get("facebook") or {}))
    ig_dates_s = [d for d, day in (store.get("days") or {}).items() if "subscribers" in (day.get("instagram") or {})]
    b_dates = [d for d, day in (store.get("days") or {}).items() if "subscribers" in (day.get("bluesky") or {})]
    fbmeta = ((store.get("meta") or {}).get("facebook") or {})
    fb_first = fbmeta.get("insightsFirstDay") or (fb_dates[0] if fb_dates else None)
    if fb_dates:
        if fb_first:
            notes["subscribers"].append(f"Facebook: follower counts from Graph API page_follows history from {fb_first}.")
        else:
            notes["subscribers"].append("Facebook: follower counts from Graph API page_follows history.")
    else:
        notes["subscribers"].append("Facebook: follower history not available.")
    if ig_dates_s:
        notes["subscribers"].append(f"Instagram: follower snapshots from {min(ig_dates_s)} onward (no full history).")
    else:
        notes["subscribers"].append("Instagram: follower history not available.")
    if b_dates:
        notes["subscribers"].append(f"Bluesky: follower snapshots from {min(b_dates)} onward (public API has no history).")
    else:
        notes["subscribers"].append("Bluesky: follower history not available.")

    # Likes
    if yt_api_ok or any("likes" in (day.get("youtube") or {}) for day in (store.get("days") or {}).values()):
        notes["likes"].append("YouTube: daily likes from YouTube Analytics (can be negative when likes are removed).")
    else:
        notes["likes"].append("YouTube: daily likes not available.")
    ig_like_dates = [d for d, day in (store.get("days") or {}).items() if "likes" in (day.get("instagram") or {})]
    if ig_like_dates:
        notes["likes"].append(f"Instagram: daily likes from Graph API insights, stored from Nov 20, 2026 ({IG_VIEWS_START}) onward (UTC days).")
    else:
        notes["likes"].append("Instagram: daily likes not available yet (needs Graph API insights).")
    fb_like_dates = sorted(d for d, day in (store.get("days") or {}).items() if "likes" in (day.get("facebook") or {}))
    if fb_like_dates:
        notes["likes"].append("Facebook: daily reactions on Page posts from Graph API Page insights (page_actions_post_reactions_total).")
    else:
        notes["likes"].append("Facebook: daily reactions on Page posts from Graph API Page insights (page_actions_post_reactions_total); not available yet in this run.")
    b_like_dates = [d for d, day in (store.get("days") or {}).items() if "likes" in (day.get("bluesky") or {})]
    if b_like_dates:
        notes["likes"].append("Bluesky: daily likes are the change in total likes on our posts between consecutive snapshots (starts once two snapshots exist).")
    else:
        notes["likes"].append("Bluesky: daily likes will appear after two daily snapshots (no history API).")

    # TikTok / Rumble (cumulative totals -> daily change)
    pc_first = (store.get("meta") or {}).get("platformCsvFirst") or {}
    for p, nm in PLATFORM_CSV_NAMES.items():
        if p in pc_first:
            notes["subscribers"].append(f"{nm}: follower count from the daily TikTok/Rumble stats file, recorded from {pc_first[p]}.")
            flow = (f"{nm}: per-video views from the daily TikTok/Rumble stats file, recorded from {pc_first[p]}; "
                    "daily views sum gains per video against its previous high (plus newly published uploads), so partial video lists never cause negative dips.")
            if p == "rumble":
                flow += " Rumble likes count only listed videos that show a like count."
            else:
                flow += " TikTok likes use the profile's total likes."
        else:
            notes["subscribers"].append(f"{nm}: no TikTok/Rumble stats recorded yet.")
            flow = f"{nm}: no TikTok/Rumble stats recorded yet."
        notes["views"].append(flow)
        notes["likes"].append(flow)

    # X
    xmeta = (store.get("meta") or {}).get("x") or {}
    x_snap_dates = sorted(d for d in (xmeta.get("postSnapshotsByDate") or {}).keys() if parse_date(d))
    x_f_dates = sorted(d for d in (xmeta.get("followersByDate") or {}).keys() if parse_date(d))
    if x_snap_dates:
        xs = x_snap_dates[0]
        x_flow = (f"X: data starts {xs} and comes from X's public post metrics (impressions and likes on each recent post); "
                  "daily views and likes are the change since the previous day's snapshot, so they appear from the second day.")
    else:
        x_flow = "X: no X post metrics recorded yet."
    notes["views"].append(x_flow)
    notes["likes"].append(x_flow)
    if x_f_dates:
        notes["subscribers"].append(f"X: follower count from the profile, recorded daily from {x_f_dates[0]}.")
    else:
        notes["subscribers"].append("X: follower history not recorded yet.")
    for n in (x_notes or []):
        for k in notes:
            notes[k].append(n)
    if offline:
        for k in notes:
            notes[k].append("Offline mode: no network calls were made; values come from cached history only.")
    return notes


def build_output(store: dict, notes: dict) -> dict:
    # build days list sorted ascending, containing only known sites/metrics
    out_days = []
    for date in sorted(store.get("days", {}).keys()):
        # Hard start: nothing before the first Unseen Faultlines YouTube upload (Nov 20, 2026).
        if str(date)[:10] < DATA_START:
            continue
        day = store["days"][date]
        if not isinstance(day, dict):
            continue
        # include day only if it has any site data
        entry = {"date": date}
        has_any = False
        for site in SITE_KEYS:
            sdata = day.get(site)
            if not isinstance(sdata, dict):
                continue
            clean = {}
            for m in ("views", "subscribers", "likes"):
                if m in sdata and sdata[m] is not None:
                    vi = safe_int(sdata[m])
                    if vi is not None:
                        clean[m] = vi
            if clean:
                entry[site] = clean
                has_any = True
        if has_any:
            out_days.append(entry)
    metrics_out = {}
    for k, v in METRICS.items():
        metrics_out[k] = {"label": v["label"], "kind": v["kind"], "notes": notes.get(k, [])}
    return {
        "generatedAt": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "sites": SITES,
        "metrics": metrics_out,
        "days": out_days,
    }


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description="Build web/data/charts.json")
    ap.add_argument("--history", default="admin/data/chart-history.json")
    ap.add_argument("--admin-history", default="admin/data/history.json")
    ap.add_argument("--analytics", default="analytics")
    ap.add_argument("--out", default="web/data/charts.json")
    ap.add_argument("--offline", action="store_true")
    ap.add_argument("--x-file", default="data/x-latest.json")
    ap.add_argument("--platform-csv", default=None, help="platform-stats.csv (default: <analytics>/platform-stats.csv)")
    args = ap.parse_args(argv)

    store = load_history(args.history)
    admin_snaps = load_admin_history(args.admin_history)
    social_snaps = load_social_history(args.analytics)
    yt_history = load_yt_history(args.analytics)
    today = denver_today()
    notes_extra: list[str] = []
    x_notes: list[str] = []

    yt_api_ok = False
    yt_fallback_used = False
    if not args.offline:
        rows = fetch_yt_analytics_rows(today)
        if rows is not None:
            apply_yt_analytics(store, rows)
            yt_api_ok = True
        else:
            yt_fallback_used = apply_yt_analytics_fallback(store, args.analytics)
    else:
        # offline: still use local analytics files if present (no network)
        yt_fallback_used = apply_yt_analytics_fallback(store, args.analytics)

    # snapshot overrides/extends (local files)
    apply_yt_snapshots(store, yt_history, admin_snaps)
    apply_social_history(store, social_snaps, admin_snaps)

    if not args.offline:
        fetch_ig_insights(store, parse_date(today) or dt.date.today(), notes_extra)
        fetch_bluesky(store, today, notes_extra)
        compute_bluesky_daily_likes(store)
        fetch_fb_insights(store, notes_extra)
    else:
        # still compute bluesky deltas from any cached totals
        compute_bluesky_daily_likes(store)

    x_path = args.x_file
    if not os.path.exists(x_path):
        alt = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "x-latest.json")
        if os.path.exists(alt) and args.x_file == "data/x-latest.json":
            x_path = alt
    apply_x(store, x_path, today, x_notes)

    pc_path = args.platform_csv or os.path.join(args.analytics, "platform-stats.csv")
    try:
        pc_first = apply_platform_csv(store, pc_path)
    except Exception as e:
        pc_first = {}
        print(f"TikTok/Rumble chart data skipped: {e.__class__.__name__}", file=sys.stderr)
    store.setdefault("meta", {})["platformCsvFirst"] = pc_first

    # ensure meta timestamps
    store.setdefault("meta", {})["generatedAt"] = dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    store.setdefault("meta", {})["offline"] = bool(args.offline)

    notes = build_notes(store, admin_snaps, social_snaps, yt_fallback_used, yt_api_ok, args.offline, x_notes)
    # append any runtime notes
    for n in notes_extra:
        # attach to most relevant metric
        if "Instagram" in n:
            notes["views"].append(n)
        elif "Bluesky" in n:
            notes["subscribers"].append(n)
        else:
            notes["views"].append(n)

    out = build_output(store, notes)
    write_json(args.history, store)
    write_json(args.out, out)
    # no tokens/emails printed
    print(f"wrote {args.out} ({len(out['days'])} days)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
