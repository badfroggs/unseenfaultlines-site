#!/usr/bin/env bash
# Refresh the UF admin dashboard data (run on the box, which holds the YouTube/Facebook/Instagram credentials).
# Usage: admin/refresh.sh [--yt]   (--yt also re-runs the existing daily YouTube/FB/IG snapshot first)
set -euo pipefail
cd "$(dirname "$0")"
A=${UF_ANALYTICS:-/workspace/unseen-faultlines/analytics}
PY=${UF_PY:-/workspace/unseen-faultlines/automation/venv/bin/python}
if [ "${1:-}" = "--yt" ]; then "$PY" "$A/yt_snapshot.py"; fi
# Instagram views/likes for Day/Week/Month/All time (UTC range totals); keeps previous file if the fetch fails
"$PY" collector/period_ranges.py || echo "IG range totals step failed; continuing" >&2
# YouTube shares since Nov 20 (YouTube Analytics); keeps previous file if the fetch fails
"$PY" collector/yt_shares.py || echo "YouTube shares step failed; continuing" >&2
# Website traffic (Cloudflare Web Analytics); keeps previous file if the fetch fails
"$PY" collector/web_analytics.py || echo "WARNING: Web analytics step failed; kept previous web-analytics.json (see message above)" >&2
# X numbers: data/x-latest.json (written by Grok Bot from the X connector until an X API token exists)
python3 collector/collect.py --analytics "$A" --x-file data/x-latest.json --out web/data/stats.json --history data/history.json
# Chart history (Views / Subscribers / Likes per day per site): appends today, backfills from the APIs, never duplicates dates
"$PY" collector/charts.py --history data/chart-history.json --admin-history data/history.json --analytics "$A" --out web/data/charts.json
# AI team recommendation note (committed source -> served copy)
# Marketing change log (admin Marketing page): joins data/marketing-changes.json with YouTube stats; keeps previous file if it fails
python3 collector/marketing.py || echo "Marketing step failed; continuing" >&2
mkdir -p web/data
cp recommendations.json web/data/recommendations.json
echo "Done. Preview: cd admin/web && python3 -m http.server 8765"
# Go live (later, after Butch approves): npx wrangler pages deploy web --project-name uf-admin   (needs the Cloudflare token + Access set up first)
