#!/usr/bin/env bash
# Refresh the UF admin dashboard data (run on the box, which holds the YouTube/Facebook/Instagram credentials).
# Usage: admin/refresh.sh [--yt]   (--yt also re-runs the existing daily YouTube/FB/IG snapshot first)
set -euo pipefail
cd "$(dirname "$0")"
A=${UF_ANALYTICS:-/workspace/unseen-faultlines/analytics}
PY=${UF_PY:-/workspace/uf-venv/bin/python}
if [ "${1:-}" = "--yt" ]; then "$PY" "$A/yt_snapshot.py"; fi
# X numbers: data/x-latest.json (written by Grok Bot from the X connector until an X API token exists)
python3 collector/collect.py --analytics "$A" --x-file data/x-latest.json --out web/data/stats.json --history data/history.json
echo "Done. Preview: cd admin/web && python3 -m http.server 8765"
# Go live (later, after Butch approves): npx wrangler pages deploy web --project-name uf-admin   (needs the Cloudflare token + Access set up first)
