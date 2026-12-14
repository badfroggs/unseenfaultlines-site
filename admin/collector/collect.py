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


def build_youtube(yt_page, yt_history, history_snapshots):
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
        label = part.get("label")
        v = part.get("views")
        if label and isinstance(v, (int, float)):
            traffic_sources.append({"label": label, "views": v})

    note_parts = []
    if analytics.get("available"):
        lag = analytics.get("lagNote")
        if lag:
            note_parts.append(lag)
    note = " ".join(note_parts) if note_parts else "Public channel totals from YouTube data."

    platform = {
        "name": "YouTube",
        "handle": "@UnseenFaultlines",
        "url": "https://www.youtube.com/@UnseenFaultlines",
        "status": "ok",
        "note": note,
        "metrics": metrics,
        "extras": {"trafficSources": traffic_sources},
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
    return {
        "name": "Instagram",
        "handle": "@unseen.faultlines",
        "url": "https://www.instagram.com/unseen.faultlines/",
        "status": "ok",
        "note": "Metrics from the Instagram professional account.",
        "metrics": metrics,
        "extras": {},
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

    youtube_platform, episodes, upcoming, _ = build_youtube(yt_page, yt_history, prelim_history)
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
    youtube_platform, episodes, upcoming, _ = build_youtube(yt_page, yt_history, merged)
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

    now = datetime.now(DENVER)
    stats = {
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



