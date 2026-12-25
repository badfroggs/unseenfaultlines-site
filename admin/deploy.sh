#!/usr/bin/env bash
set -euo pipefail

# deploy.sh - Deploy Unseen Faultlines private admin dashboard to Cloudflare Pages.
# Location: admin/deploy.sh inside a repo clone at /workspace/uf-redesign.
# Usage:
#   ./deploy.sh [--no-yt] [--x-file PATH]
#   --no-yt        Run ./refresh.sh without --yt
#   --x-file PATH  Copy PATH to data/x-latest.json before refresh

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

NO_YT=0
X_FILE=""

usage() {
  echo "Usage: $0 [--no-yt] [--x-file PATH]" >&2
  exit 2
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --no-yt)
      NO_YT=1
      shift
      ;;
    --x-file)
      if [[ $# -lt 2 ]]; then
        echo "ERROR: --x-file requires a PATH argument" >&2
        usage
      fi
      X_FILE="$2"
      shift 2
      ;;
    -h|--help)
      usage
      ;;
    *)
      echo "ERROR: Unknown argument: $1" >&2
      usage
      ;;
  esac
done

echo "==> Unseen Faultlines admin deploy"
echo "    Working dir: $SCRIPT_DIR"

# Step 2 (pre-refresh): optionally copy X file into place before refresh.
if [[ -n "$X_FILE" ]]; then
  if [[ ! -f "$X_FILE" ]]; then
    echo "ERROR: --x-file not found: $X_FILE" >&2
    exit 1
  fi
  mkdir -p data
  cp -f "$X_FILE" "data/x-latest.json"
  echo "==> Copied X data from $X_FILE to data/x-latest.json"
fi

# Step 2: X numbers must exist (written beforehand by caller).
if [[ ! -f "data/x-latest.json" ]]; then
  echo "ERROR: data/x-latest.json is missing. The X connector is not available to this script;" >&2
  echo "       write data/x-latest.json beforehand or pass --x-file PATH." >&2
  exit 1
fi

# Warn if X data is older than 26 hours, but continue.
X_AGE_SECS=$(python3 - <<'PY'
import os, time
p = "data/x-latest.json"
try:
    age = int(time.time() - os.path.getmtime(p))
    print(age)
except Exception:
    print(-1)
PY
)
if [[ "$X_AGE_SECS" -lt 0 ]]; then
  echo "WARNING: Could not determine age of data/x-latest.json" >&2
elif [[ "$X_AGE_SECS" -gt $((26 * 60 * 60)) ]]; then
  X_AGE_HOURS=$((X_AGE_SECS / 3600))
  echo "WARNING: data/x-latest.json is ${X_AGE_HOURS} hours old (> 26h). Continuing." >&2
else
  echo "==> data/x-latest.json age OK ($((X_AGE_SECS / 60)) minutes)"
fi

# Step 1: refresh snapshot + rebuild stats.json.
if [[ "$NO_YT" -eq 1 ]]; then
  echo "==> Step 1: Running ./refresh.sh (no --yt)"
  ./refresh.sh
else
  echo "==> Step 1: Running ./refresh.sh --yt"
  ./refresh.sh --yt
fi

# Step 3: sanity checks before deploy.
echo "==> Step 3: Sanity checks"

if [[ ! -f "web/data/stats.json" ]]; then
  echo "ERROR: web/data/stats.json does not exist after refresh." >&2
  exit 1
fi

# Validate JSON.
python3 - <<'PY'
import json, sys
p = "web/data/stats.json"
try:
    with open(p, "r", encoding="utf-8") as f:
        json.load(f)
except Exception as e:
    print(f"ERROR: {p} is not valid JSON: {e}", file=sys.stderr)
    sys.exit(1)
print("    stats.json is valid JSON")
PY

# Website stats guard: refuse to publish a Website tab that would show "No data"
# while Cloudflare breakdowns show real traffic (daily totals missing).
python3 - <<'PYGUARD'
import json, sys
s = json.load(open("web/data/stats.json", encoding="utf-8"))
w = s.get("website") or {}
if w.get("available"):
    periods = w.get("periods") or {}
    traffic = any((p or {}).get("topPages") or (p or {}).get("countries") for p in periods.values())
    if traffic and not (w.get("days") or {}):
        print("ERROR: website stats have traffic breakdowns but no daily totals; refusing to publish 'No data'.", file=sys.stderr)
        sys.exit(1)
    a = periods.get("all") or {}
    print(f"    website stats OK (fetchedAt {w.get('fetchedAt')}, all-time pageViews={a.get('pageViews')}, visits={a.get('visits')}, days={len(w.get('days') or {})})")
PYGUARD

# Check for email address patterns in stats.json, index.html, app.js.
EMAIL_RE='[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}'
check_no_email() {
  local file="$1"
  if [[ ! -f "$file" ]]; then
    echo "ERROR: Required file missing for sanity check: $file" >&2
    exit 1
  fi
  if grep -E -n "$EMAIL_RE" "$file" >/tmp/uf_admin_email_hits.txt 2>/dev/null; then
    echo "ERROR: Email-like pattern found in $file. Aborting before deploy." >&2
    # Show line numbers only (not the content, to avoid leaking secrets in logs).
    awk -F: '{print "  line " $1}' /tmp/uf_admin_email_hits.txt >&2 || true
    rm -f /tmp/uf_admin_email_hits.txt
    exit 1
  fi
  rm -f /tmp/uf_admin_email_hits.txt
  echo "    No email patterns in $file"
}

# Every static HTML/JS/JSON file served from web/ (all tabs, including Marketing, Website and
# Recommendations, plus every data file), so new pages are covered automatically.
shopt -s nullglob
EMAIL_SCAN_FILES=(web/data/stats.json web/*.html web/*.js web/*.json web/data/*.html web/data/*.js web/data/*.json web/vendor/*.js)
shopt -u nullglob
for f in "${EMAIL_SCAN_FILES[@]}"; do check_no_email "$f"; done

# Step 4: read Cloudflare credentials.
echo "==> Step 4: Loading Cloudflare credentials"
CF_TOKEN_FILE="/home/box/.secrets/cf-uf-admin.token"
if [[ ! -f "$CF_TOKEN_FILE" ]]; then
  echo "ERROR: Cloudflare token file missing: $CF_TOKEN_FILE" >&2
  exit 1
fi
CLOUDFLARE_API_TOKEN="$(tr -d '\r\n[:space:]' < "$CF_TOKEN_FILE")"
if [[ -z "$CLOUDFLARE_API_TOKEN" ]]; then
  echo "ERROR: Cloudflare token file is empty: $CF_TOKEN_FILE" >&2
  exit 1
fi
export CLOUDFLARE_API_TOKEN
export CLOUDFLARE_ACCOUNT_ID="052db0b1c0a91a1b4ae8542a5a45083c"
# Never echo the token.

# Step 5: deploy via Wrangler, then verify via Cloudflare API.
echo "==> Step 5: Deploying to Cloudflare Pages (uf-admin)"

# Wrangler cache: keep it in a private user-owned folder. Without this, Wrangler walks up to the
# root-owned /node_modules and fails with EACCES on /node_modules/.cache/wrangler.
# Wrangler 4.176 honors WRANGLER_CACHE_DIR (not CACHE_DIR).
mkdir -p /home/box/.cache/wrangler && chmod 700 /home/box/.cache/wrangler
export WRANGLER_CACHE_DIR=/home/box/.cache/wrangler

WRANGLER="/workspace/uf-admin-tools/node_modules/.bin/wrangler"
if [[ ! -x "$WRANGLER" ]]; then
  WRANGLER="npx --yes wrangler@4"
  echo "    Using npx wrangler@4"
else
  echo "    Using $WRANGLER"
fi

set +e
# shellcheck disable=SC2086
$WRANGLER pages deploy web --project-name uf-admin --branch main --commit-dirty=true
WRANGLER_EXIT=$?
set -e

if [[ "$WRANGLER_EXIT" -ne 0 ]]; then
  echo "    Wrangler exited with code $WRANGLER_EXIT (may be harmless); verifying via API..."
else
  echo "    Wrangler exited 0; verifying via API..."
fi

# Verify newest production deployment via Cloudflare API.
# Do not trust wrangler exit code alone. Never print the token.
DEPLOY_VERIFY_RESULT=$(python3 - <<'PY'
import json, os, sys, time, urllib.request, urllib.error

token = os.environ.get("CLOUDFLARE_API_TOKEN", "")
account_id = os.environ.get("CLOUDFLARE_ACCOUNT_ID", "")
project = "uf-admin"
if not token or not account_id:
    print("DEPLOY FAILED|missing credentials in env")
    sys.exit(0)

url = f"https://api.cloudflare.com/client/v4/accounts/{account_id}/pages/projects/{project}/deployments?per_page=10&sort_by=created_on&sort_order=desc"
req = urllib.request.Request(url, headers={
    "Authorization": f"Bearer {token}",
    "Accept": "application/json",
    "User-Agent": "uf-admin-deploy-script/1.0",
})
try:
    with urllib.request.urlopen(req, timeout=30) as resp:
        data = json.loads(resp.read().decode("utf-8"))
except Exception as e:
    print(f"DEPLOY FAILED|api request error: {e.__class__.__name__}")
    sys.exit(0)

if not data.get("success"):
    # Do not print full response (may contain sensitive info); just indicate failure.
    errs = data.get("errors") or []
    msg = "api returned success=false"
    if errs and isinstance(errs, list) and isinstance(errs[0], dict):
        code = errs[0].get("code")
        if code is not None:
            msg = f"api error code {code}"
    print(f"DEPLOY FAILED|{msg}")
    sys.exit(0)

results = data.get("result") or []
# Find newest production deployment.
prod = None
for d in results:
    if d.get("environment") == "production":
        prod = d
        break
if prod is None and results:
    # Fallback: take newest overall if no explicit production flag found.
    prod = results[0]
if prod is None:
    print("DEPLOY FAILED|no deployments found")
    sys.exit(0)

latest_stage = (prod.get("latest_stage") or {})
status = latest_stage.get("status") or "unknown"
created_on = prod.get("created_on") or ""

# Parse created_on (ISO 8601 like 2026-05-13T12:34:56.789Z)
created_ts = None
for fmt in ("%Y-%m-%dT%H:%M:%S.%fZ", "%Y-%m-%dT%H:%M:%SZ"):
    try:
        created_ts = time.mktime(time.strptime(created_on, fmt))
        # time.strptime parses as local time; adjust by treating as UTC roughly.
        # Better: use calendar.timegm for UTC.
        break
    except Exception:
        created_ts = None
if created_ts is not None:
    # Reparse as UTC properly.
    import calendar
    for fmt in ("%Y-%m-%dT%H:%M:%S.%fZ", "%Y-%m-%dT%H:%M:%SZ"):
        try:
            created_ts = calendar.timegm(time.strptime(created_on, fmt))
            break
        except Exception:
            pass

now = time.time()
age_ok = False
age_mins = None
if created_ts is not None:
    age_secs = now - created_ts
    age_mins = int(age_secs // 60)
    age_ok = age_secs <= 10 * 60
else:
    age_ok = False

if status == "success" and age_ok:
    print(f"DEPLOY OK|status={status} age_min={age_mins}")
else:
    reason = f"status={status}"
    if age_mins is not None:
        reason += f" age_min={age_mins}"
    else:
        reason += " age=unknown"
    if not age_ok:
        reason += " (not within 10 min)"
    print(f"DEPLOY FAILED|{reason}")
PY
)

DEPLOY_STATUS="${DEPLOY_VERIFY_RESULT%%|*}"
DEPLOY_DETAIL="${DEPLOY_VERIFY_RESULT#*|}"

if [[ "$DEPLOY_STATUS" == "DEPLOY OK" ]]; then
  echo "DEPLOY OK ($DEPLOY_DETAIL)"
else
  echo "DEPLOY FAILED ($DEPLOY_DETAIL)" >&2
  exit 1
fi

# Step 6: verify protection / access.
echo "==> Step 6: Access checks"

check_status() {
  local url="$1"
  local expected="$2"
  local label="$3"
  local code
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$url" || true)"
  if [[ "$code" == "$expected" ]]; then
    echo "    ACCESS OK: $label ($code)"
    return 0
  else
    echo "    ACCESS PROBLEM: $label expected $expected got $code" >&2
    return 1
  fi
}

ACCESS_FAIL=0
check_status "https://admin.unseenfaultlines.com/" "302" "admin root" || ACCESS_FAIL=1
check_status "https://admin.unseenfaultlines.com/data/stats.json" "302" "admin stats.json" || ACCESS_FAIL=1
check_status "https://uf-admin.pages.dev/data/stats.json" "302" "pages.dev stats.json" || ACCESS_FAIL=1
check_status "https://admin.unseenfaultlines.com/data/charts.json" "302" "admin charts.json" || ACCESS_FAIL=1
check_status "https://admin.unseenfaultlines.com/data/chart-history.json" "302" "admin chart-history.json" || ACCESS_FAIL=1
check_status "https://unseenfaultlines.com/" "200" "public site root" || ACCESS_FAIL=1

# Summary
echo ""
echo "================ DEPLOY SUMMARY ================"
echo "Refresh:      completed (mode: $( [[ "$NO_YT" -eq 1 ]] && echo "no-yt" || echo "yt" ))"
echo "X data:       present (data/x-latest.json)"
echo "Sanity:       passed (JSON valid, no email patterns)"
echo "Deploy:       $DEPLOY_STATUS ($DEPLOY_DETAIL)"
if [[ "$ACCESS_FAIL" -eq 0 ]]; then
  echo "Access:       OK (admin protected, public site 200)"
  echo "================================================"
  exit 0
else
  echo "Access:       PROBLEM (see above)"
  echo "================================================"
  exit 1
fi
