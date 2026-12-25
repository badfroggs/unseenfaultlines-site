#!/usr/bin/env python3
"""Refresh admin/data/web-analytics.json from Cloudflare Web Analytics (RUM).

Queries Cloudflare GraphQL rumPageloadEventsAdaptiveGroups for the UF website.
Never prints tokens. On any failure the previous file is kept unchanged.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path
from zoneinfo import ZoneInfo

DENVER = ZoneInfo("America/Denver")
TRACKING_START_DAY = dt.date(2026, 12, 15)
TRACKING_START_UTC = "2026-12-15T07:00:00Z"  # midnight Dec 15 in Denver (UTC-7)
ACCOUNT_TAG = "052db0b1c0a91a1b4ae8542a5a45083c"
SITE_TAG = "cac9302d731e4be68fe4d5ee63e4a8e6"
API_URL = "https://api.cloudflare.com/client/v4/graphql"
OUT = Path(__file__).resolve().parent.parent / "data" / "web-analytics.json"


def log(msg: str) -> None:
    print(msg, file=sys.stderr)


def read_token() -> str | None:
    token = os.environ.get("CF_WEB_ANALYTICS_TOKEN", "").strip()
    if token:
        return token
    path = Path("/home/box/.secrets/cf-web-analytics.token")
    if path.exists():
        try:
            token = path.read_text(encoding="utf-8").strip()
            if token:
                return token
        except Exception:
            pass
    file_env = os.environ.get("CF_WEB_ANALYTICS_TOKEN_FILE", "").strip()
    if file_env:
        p = Path(file_env)
        if p.exists():
            try:
                token = p.read_text(encoding="utf-8").strip()
                if token:
                    return token
            except Exception:
                pass
    return None


def gql(token: str, query: str, variables: dict) -> dict:
    body = json.dumps({"query": query, "variables": variables}).encode("utf-8")
    req = urllib.request.Request(
        API_URL,
        data=body,
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {token}",
            "User-Agent": "uf-admin-collector/1.0",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        payload = json.loads(resp.read().decode("utf-8"))
    if not isinstance(payload, dict):
        raise RuntimeError("GraphQL response was not an object")
    if payload.get("errors"):
        # Keep the API's own message (never contains the token) so failures can be diagnosed.
        msgs = "; ".join(str((e or {}).get("message", ""))[:200] for e in payload["errors"][:3] if isinstance(e, dict))
        raise RuntimeError(f"GraphQL returned errors: {msgs}")
    data = payload.get("data")
    if not isinstance(data, dict):
        raise RuntimeError("GraphQL response missing data")
    return data


def iso_z(value: dt.datetime) -> str:
    if value.tzinfo is None:
        value = value.replace(tzinfo=dt.timezone.utc)
    return value.astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_hour(value: str) -> dt.datetime | None:
    if not value:
        return None
    s = str(value).strip()
    try:
        if s.endswith("Z"):
            s = s[:-1] + "+00:00"
        d = dt.datetime.fromisoformat(s)
        if d.tzinfo is None:
            d = d.replace(tzinfo=dt.timezone.utc)
        return d.astimezone(dt.timezone.utc)
    except Exception:
        return None


def fetch_minute_buckets(token: str, now_utc: dt.datetime) -> list[dict]:
    """Fallback for the hourly query: same rows grouped by minute (bucket_days handles both)."""
    query = """
query($accountTag: String!, $siteTag: String!, $datetime_geq: Time!, $datetime_lt: Time!, $limit: Int!) {
  viewer {
    accounts(filter: {accountTag: $accountTag}) {
      rumPageloadEventsAdaptiveGroups(
        limit: $limit
        filter: {siteTag: $siteTag, datetime_geq: $datetime_geq, datetime_lt: $datetime_lt}
        orderBy: [datetimeMinute_ASC]
      ) {
        count
        sum { visits }
        dimensions { datetimeMinute }
      }
    }
  }
}
"""
    variables = {
        "accountTag": ACCOUNT_TAG,
        "siteTag": SITE_TAG,
        "datetime_geq": TRACKING_START_UTC,
        "datetime_lt": iso_z(now_utc),
        "limit": 10000,
    }
    data = gql(token, query, variables)
    accounts = (((data.get("viewer") or {}).get("accounts")) or [])
    if not accounts:
        return []
    groups = (accounts[0] or {}).get("rumPageloadEventsAdaptiveGroups") or []
    out = []
    for row in groups if isinstance(groups, list) else []:
        if isinstance(row, dict):
            dims = dict(row.get("dimensions") or {})
            dims["datetimeHour"] = dims.get("datetimeMinute")
            out.append({**row, "dimensions": dims})
    return out


def fetch_hourly(token: str, now_utc: dt.datetime) -> list[dict]:
    query = """
query($accountTag: String!, $siteTag: String!, $datetime_geq: Time!, $datetime_lt: Time!, $limit: Int!) {
  viewer {
    accounts(filter: {accountTag: $accountTag}) {
      rumPageloadEventsAdaptiveGroups(
        limit: $limit
        filter: {siteTag: $siteTag, datetime_geq: $datetime_geq, datetime_lt: $datetime_lt}
        orderBy: [datetimeHour_ASC]
      ) {
        count
        sum { visits }
        dimensions { datetimeHour }
      }
    }
  }
}
"""
    variables = {
        "accountTag": ACCOUNT_TAG,
        "siteTag": SITE_TAG,
        "datetime_geq": TRACKING_START_UTC,
        "datetime_lt": iso_z(now_utc),
        "limit": 10000,
    }
    data = gql(token, query, variables)
    accounts = (((data.get("viewer") or {}).get("accounts")) or [])
    if not accounts:
        return []
    groups = (accounts[0] or {}).get("rumPageloadEventsAdaptiveGroups") or []
    return groups if isinstance(groups, list) else []


def fetch_dimension(token: str, dim: str, start_utc: dt.datetime, end_utc: dt.datetime) -> list[dict]:
    # dim is requestPath, refererHost, countryName, or deviceType
    query = f"""
query($accountTag: String!, $siteTag: String!, $datetime_geq: Time!, $datetime_lt: Time!, $limit: Int!) {{
  viewer {{
    accounts(filter: {{accountTag: $accountTag}}) {{
      rumPageloadEventsAdaptiveGroups(
        limit: $limit
        filter: {{siteTag: $siteTag, datetime_geq: $datetime_geq, datetime_lt: $datetime_lt}}
        orderBy: [count_DESC]
      ) {{
        count
        sum {{ visits }}
        dimensions {{ {dim} }}
      }}
    }}
  }}
}}
"""
    variables = {
        "accountTag": ACCOUNT_TAG,
        "siteTag": SITE_TAG,
        "datetime_geq": iso_z(start_utc),
        "datetime_lt": iso_z(end_utc),
        "limit": 200,
    }
    data = gql(token, query, variables)
    accounts = (((data.get("viewer") or {}).get("accounts")) or [])
    if not accounts:
        return []
    groups = (accounts[0] or {}).get("rumPageloadEventsAdaptiveGroups") or []
    return groups if isinstance(groups, list) else []


def fetch_named_dimension(token: str, dim: str, start_utc: dt.datetime, end_utc: dt.datetime) -> list[dict]:
    """Return a page-view breakdown, or no breakdown if its query fails."""
    try:
        rows = fetch_dimension(token, dim, start_utc, end_utc)
    except Exception:
        return []
    items = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        dims = row.get("dimensions") or {}
        raw_name = dims.get(dim)
        if raw_name is None:
            continue
        name = str(raw_name).strip()
        count = row.get("count")
        if not name or not isinstance(count, (int, float)) or isinstance(count, bool):
            continue
        items.append({"name": name, "pageViews": int(count)})
    items.sort(key=lambda x: x["pageViews"], reverse=True)
    return items[:10]


def bucket_days(hourly_groups: list[dict]) -> dict[str, dict[str, int]]:
    days: dict[str, dict[str, int]] = {}
    for row in hourly_groups:
        if not isinstance(row, dict):
            continue
        dims = row.get("dimensions") or {}
        hour = parse_hour(dims.get("datetimeHour"))
        if hour is None:
            continue
        day = hour.astimezone(DENVER).date().isoformat()
        count = row.get("count")
        visits = ((row.get("sum") or {}).get("visits"))
        if not isinstance(count, (int, float)) or isinstance(count, bool):
            continue
        if not isinstance(visits, (int, float)) or isinstance(visits, bool):
            visits = 0
        item = days.setdefault(day, {"pageViews": 0, "visits": 0})
        item["pageViews"] += int(count)
        item["visits"] += int(visits)
    return dict(sorted(days.items()))


def sum_window(hourly_groups: list[dict], start_day: dt.date, end_day: dt.date) -> tuple[int, int, bool]:
    # end_day inclusive
    total_views = 0
    total_visits = 0
    saw = False
    for row in hourly_groups:
        if not isinstance(row, dict):
            continue
        dims = row.get("dimensions") or {}
        hour = parse_hour(dims.get("datetimeHour"))
        if hour is None:
            continue
        day = hour.astimezone(DENVER).date()
        if day < start_day or day > end_day:
            continue
        count = row.get("count")
        visits = ((row.get("sum") or {}).get("visits"))
        if not isinstance(count, (int, float)) or isinstance(count, bool):
            continue
        if not isinstance(visits, (int, float)) or isinstance(visits, bool):
            visits = 0
        total_views += int(count)
        total_visits += int(visits)
        saw = True
    return total_views, total_visits, saw


def denver_day_start_utc(day: dt.date) -> dt.datetime:
    local = dt.datetime(day.year, day.month, day.day, 0, 0, 0, tzinfo=DENVER)
    return local.astimezone(dt.timezone.utc)


def build_period(token: str, name: str, start_day: dt.date, end_day: dt.date, hourly_groups: list[dict], now_utc: dt.datetime) -> dict:
    # clamp start
    clamped_start = max(start_day, TRACKING_START_DAY)
    if clamped_start > end_day:
        # window entirely before tracking / invalid
        return {
            "start": clamped_start.isoformat(),
            "end": end_day.isoformat(),
            "pageViews": None,
            "visits": None,
            "topPages": [],
            "referrers": [],
            "countries": [],
            "devices": [],
            "hasData": False,
        }

    page_views, visits, saw = sum_window(hourly_groups, clamped_start, end_day)
    start_utc = denver_day_start_utc(clamped_start)
    # end is exclusive: start of tomorrow in Denver, but not beyond now_utc
    end_excl_utc = denver_day_start_utc(end_day + dt.timedelta(days=1))
    if end_excl_utc > now_utc:
        end_excl_utc = now_utc
    if start_utc >= end_excl_utc:
        return {
            "start": clamped_start.isoformat(),
            "end": end_day.isoformat(),
            "pageViews": None,
            "visits": None,
            "topPages": [],
            "referrers": [],
            "countries": [],
            "devices": [],
            "hasData": False,
        }

    top_pages = []
    referrers = []
    try:
        page_rows = fetch_dimension(token, "requestPath", start_utc, end_excl_utc)
        for row in page_rows:
            if not isinstance(row, dict):
                continue
            dims = row.get("dimensions") or {}
            path = dims.get("requestPath")
            if not isinstance(path, str) or not path:
                continue
            count = row.get("count")
            if not isinstance(count, (int, float)) or isinstance(count, bool):
                continue
            top_pages.append({"path": path, "pageViews": int(count)})
        top_pages.sort(key=lambda x: x["pageViews"], reverse=True)
        top_pages = top_pages[:10]
    except Exception:
        # If dimension query fails, keep period totals but no breakdown.
        top_pages = []

    try:
        ref_rows = fetch_dimension(token, "refererHost", start_utc, end_excl_utc)
        for row in ref_rows:
            if not isinstance(row, dict):
                continue
            dims = row.get("dimensions") or {}
            host = dims.get("refererHost")
            if host is None:
                host = ""
            if not isinstance(host, str):
                host = str(host)
            host = host.strip()
            if host == "":
                host = "(direct)"
            count = row.get("count")
            if not isinstance(count, (int, float)) or isinstance(count, bool):
                continue
            referrers.append({"host": host, "pageViews": int(count)})
        referrers.sort(key=lambda x: x["pageViews"], reverse=True)
        referrers = referrers[:10]
    except Exception:
        referrers = []

    countries = fetch_named_dimension(token, "countryName", start_utc, end_excl_utc)
    devices = fetch_named_dimension(token, "deviceType", start_utc, end_excl_utc)

    return {
        "start": clamped_start.isoformat(),
        "end": end_day.isoformat(),
        "pageViews": int(page_views) if saw else None,
        "visits": int(visits) if saw else None,
        "topPages": top_pages,
        "referrers": referrers,
        "countries": countries,
        "devices": devices,
        "hasData": bool(saw),
    }


def main() -> int:
    token = read_token()
    if not token:
        log("Web analytics skipped (no CF_WEB_ANALYTICS_TOKEN available); kept previous file.")
        return 0

    now_utc = dt.datetime.now(dt.timezone.utc)
    today_denver = now_utc.astimezone(DENVER).date()

    try:
        hourly = fetch_hourly(token, now_utc)
        days = bucket_days(hourly)
        if not days:
            # Hourly came back empty: retry once, then fall back to minute buckets.
            log("Web analytics: hourly query returned no rows; retrying.")
            hourly = fetch_hourly(token, now_utc)
            days = bucket_days(hourly)
        if not days:
            hourly = fetch_minute_buckets(token, now_utc)
            days = bucket_days(hourly)
            if days:
                log("Web analytics: used minute-bucket fallback for daily totals.")

        periods = {}
        windows = {
            "day": (today_denver, today_denver),
            "week": (today_denver - dt.timedelta(days=6), today_denver),
            "month": (today_denver.replace(day=1), today_denver),  # calendar month, same as the page filter
            "year": (dt.date(today_denver.year, 1, 1), today_denver),
            "all": (TRACKING_START_DAY, today_denver),
        }
        for name, (start_day, end_day) in windows.items():
            periods[name] = build_period(token, name, start_day, end_day, hourly, now_utc)

        out = {
            "fetchedAt": now_utc.astimezone(DENVER).isoformat(timespec="seconds"),
            "trackingStart": TRACKING_START_DAY.isoformat(),
            "source": "Cloudflare Web Analytics (rumPageloadEventsAdaptiveGroups)",
            "days": days,
            "periods": periods,
        }

        if not days and any((p or {}).get("topPages") or (p or {}).get("countries") for p in periods.values()):
            # Breakdowns show traffic but daily totals are missing: publishing this would show "No data".
            log("Web analytics ERROR: breakdowns have traffic but daily totals are empty; kept previous file.")
            return 1
        if not days:
            log("Web analytics WARNING: no daily totals returned (no traffic recorded?).")

        OUT.parent.mkdir(parents=True, exist_ok=True)
        tmp = OUT.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8")
        tmp.replace(OUT)
        log("Web analytics updated.")
        return 0
    except urllib.error.HTTPError as e:
        log(f"Web analytics failed (HTTP {getattr(e, 'code', '?')}); kept previous file.")
        return 1
    except Exception as e:
        log(f"Web analytics failed ({e.__class__.__name__}: {str(e)[:300]}); kept previous file.")
        return 1


if __name__ == "__main__":
    sys.exit(main())
