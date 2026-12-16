#!/usr/bin/env bash
# Build the PRIVATE dev review copy and deploy it to Cloudflare Pages project uf-site-dev
# (dev.unseenfaultlines.com, behind Cloudflare Access). Never touches the live site.
set -euo pipefail
cd "$(dirname "$0")/.."
python3 scripts/sync-shorts.py
rm -rf dist
PUBLIC_DEV_SITE=1 npx astro build
rm -f dist/CNAME            # the dev copy must never claim the prod domain
grep -q 'Disallow: /' dist/robots.txt
grep -q 'noindex' dist/index.html
CLOUDFLARE_API_TOKEN="$(tr -d '\r\n[:space:]' < /home/box/.secrets/cf-uf-admin.token)"
export CLOUDFLARE_API_TOKEN
export CLOUDFLARE_ACCOUNT_ID="052db0b1c0a91a1b4ae8542a5a45083c"
npx --yes wrangler@4 pages deploy dist --project-name uf-site-dev --branch main --commit-dirty=true
