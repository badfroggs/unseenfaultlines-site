#!/usr/bin/env python3
"""Build data/stats.json for the Unseen Faultlines admin dashboard.

Stdlib only. Never prints or writes any token or email address.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

DENVER = ZoneInfo("America/Denver")
TODAY = datetime.now(DENVER).date().isoformat()  # America/Denver date
BSKY_ACTOR = "unseenfaultlines.bsky.social"
BSKY_PROFILE = "https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=" + BSKY_ACTOR
BSKY_FEED = "https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=" + BSKY_ACTOR + "&limit=50"


def load_json(path: Path):
    with path.open("r", encoding="utf-8") as f:
        return json.load(f)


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
def build_facebook(social_latest, history_snapshots):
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
    note = "Post reach and engagement are not available for this app token (needs pages_read_user_content or Page Public Content Access)."
    return {
        "name": "Facebook",
        "handle": "Unseen Faultlines",
        "url": "https://www.facebook.com/profile.php?id=61569603121389",
        "status": "ok",
        "note": note,
        "metrics": metrics,
        "extras": {},
    }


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
        "handle": "@unseenfaultlines.bsky.social",
        "url": "https://bsky.app/profile/unseenfaultlines.bsky.social",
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
    tiles.append({"key": "fbViews", "label": "Facebook views", "value": None, "text": "Needs permission",
                  "note": "Facebook does not share Page views with this app token yet"})

    # Row 3: engagement
    def eng(field_x, field_b, field_ig, yt_field):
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
        missing.append("Facebook")
        return parts, missing

    for key, label, fx, fb_, fi, fy in [
        ("likes", "Total likes", "likes", "likes", "likes", "likes"),
        ("comments", "Total comments and replies", "replies", "replies", "comments", "comments"),
        ("shares", "Total shares and reposts", "reposts", "reposts", "shares", None),
    ]:
        parts, missing = eng(fx, fb_, fi, fy)
        note = "Includes " + ", ".join(n for n, _ in parts) if parts else "No data"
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
    for site, hk in [("youtube", "subscribers"), ("facebook", "followers"), ("instagram", "followers"), ("x", "followers"), ("bluesky", "followers")]:
        b = _num(((base or {}).get(site) or {}).get(hk))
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
                      "note": f"YouTube only, {_label_day(start)} to {_label_day(today)}; no 7-day history yet for Instagram or X; Facebook and Bluesky do not share views"})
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


def merge_history(existing_snapshots: list[dict], yt_hist_entries: list[dict], fb_ig_history: list[dict], today_snap: dict) -> list[dict]:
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
        for k in ("youtube", "x", "bluesky", "facebook", "instagram"):
            if isinstance(s.get(k), dict):
                e.setdefault(k, {}).update({kk: vv for kk, vv in s[k].items() if vv is not None})

    # add/replace today's snapshot
    d = today_snap["date"]
    e = ensure(d)
    for k in ("youtube", "x", "bluesky", "facebook", "instagram"):
        if isinstance(today_snap.get(k), dict):
            e.setdefault(k, {}).update({kk: vv for kk, vv in today_snap[k].items() if vv is not None})

    # sort and clean
    out = []
    for d in sorted(by_date.keys()):
        item = {"date": d}
        for k in ("youtube", "x", "bluesky", "facebook", "instagram"):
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

    prelim_history = merge_history(existing_snapshots, yt_hist_entries, fb_ig_history, {"date": TODAY})

    youtube_platform, episodes, upcoming, _ = build_youtube(yt_page, yt_history, prelim_history, social_latest)
    facebook_platform = build_facebook(social_latest, prelim_history)
    instagram_platform = build_instagram(social_latest, prelim_history)
    x_platform, x_posts = build_x(x_data, prelim_history)
    bluesky_platform, bsky_posts = build_bluesky(args.offline, prelim_history)

    platforms = {
        "youtube": youtube_platform,
        "x": x_platform,
        "bluesky": bluesky_platform,
        "facebook": facebook_platform,
        "instagram": instagram_platform,
    }

    today_snap = build_today_snapshot(platforms)
    # make sure today's snapshot reflects real values even if metric computation used prelim
    merged = merge_history(existing_snapshots, yt_hist_entries, fb_ig_history, today_snap)

    # Recompute metrics with final merged history (so change7/30 use full history incl. today)
    youtube_platform, episodes, upcoming, _ = build_youtube(yt_page, yt_history, merged, social_latest)
    facebook_platform = build_facebook(social_latest, merged)
    instagram_platform = build_instagram(social_latest, merged)
    x_platform, x_posts = build_x(x_data, merged)
    # Bluesky already fetched (or skipped) above; recompute metrics only using merged history.
    if bluesky_platform.get("status") == "ok":
        # rebuild metrics with merged history but keep fetched posts/note
        # easiest: just recompute change values by rebuilding platform
        pass
    platforms = {
        "youtube": youtube_platform,
        "x": x_platform,
        "bluesky": bluesky_platform,
        "facebook": facebook_platform,
        "instagram": instagram_platform,
    }
    today_snap = build_today_snapshot(platforms)
    merged = merge_history(existing_snapshots, yt_hist_entries, fb_ig_history, today_snap)

    try:
        overview = build_overview(platforms, merged, yt_page, social_latest, x_data, bsky_posts, bluesky_platform.get("status") == "ok")
    except Exception as e:
        overview = {"tiles": [], "error": e.__class__.__name__}

    now = datetime.now(DENVER)
    stats = {
        "overview": overview,
        "generatedAt": now.isoformat(),
        "generatedLabel": generated_label(now),
        "platforms": platforms,
        "episodes": episodes,
        "upcoming": upcoming,
        "history": merged,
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



