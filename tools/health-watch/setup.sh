#!/usr/bin/env bash
# Sets up the watcher on Cloudflare: Hyperdrive (the database, certificate checked), the Worker, its secrets.
# Safe to run again. Prints no secret. How-to and token permissions: docs/early-warnings.md.
#
#   ./setup.sh --sql-only   only make out/watch-login.sql (run it in Supabase). Needs nothing from Cloudflare.
#                           To change the database password later: this again, run the SQL, then ./setup.sh.
#   ./setup.sh              Hyperdrive, deploy, secrets.
#
# Needs: Node 22+, CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID.
# First run also: SUPABASE_POOLER_URL (session pooler, no password), DB_CA_CERT_FILE, ALERT_EMAIL.
# Optional: TYPESAFE_API_KEY (without it, every unclear case goes to the owner). Asked for if run by hand.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
# The certificate path is the caller's: make it absolute before moving into this folder.
[ -z "${DB_CA_CERT_FILE:-}" ] || DB_CA_CERT_FILE="$(cd "$(dirname "$DB_CA_CERT_FILE")" && pwd)/$(basename "$DB_CA_CERT_FILE")"
cd "$here"
umask 077
case "${1:-}" in
  "") ;;
  --sql-only)
    node setup-lib.mjs sql
    echo "Now run $PWD/out/watch-login.sql in Supabase's SQL editor (it holds no password)."
    exit 0 ;;
  *) sed -n '2,11p' setup.sh; exit 2 ;;
esac
: "${CLOUDFLARE_API_TOKEN:?is not set}" "${CLOUDFLARE_ACCOUNT_ID:?is not set}"
export WRANGLER_SEND_METRICS=false
[ -z "${HTTPS_PROXY:-}" ] || export NODE_USE_ENV_PROXY=1
ask() { # NAME "question": only when run by hand; typed text is not shown
  [ -n "${!1:-}" ] || [ ! -t 0 ] || { read -r -s -p "$2: " "$1"; echo; }
  export "${1?}"
}
if [ -z "${WRANGLER:-}" ]; then
  [ -x node_modules/.bin/wrangler ] || npm ci --no-audit --no-fund
  WRANGLER=node_modules/.bin/wrangler
fi
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT

echo "1/3 Hyperdrive"
if [ -f out/db-password ]; then
  ask SUPABASE_POOLER_URL "Supabase session pooler address, without password"
  export SUPABASE_POOLER_URL
fi
export DB_CA_CERT_FILE="${DB_CA_CERT_FILE:-}"
id=$(node setup-lib.mjs hyperdrive)
[[ "$id" =~ ^[0-9a-f]{32}$ ]] || { echo "STOP: no Hyperdrive id"; exit 1; }
sed "s/00000000000000000000000000000000/$id/" wrangler.jsonc >wrangler.deploy.jsonc

echo "2/3 deploy"
"$WRANGLER" deploy -c wrangler.deploy.jsonc

echo "3/3 secrets"
# If this list cannot be read, stop: guessing would ask for, or report as missing, what is already there.
"$WRANGLER" secret list -c wrangler.deploy.jsonc >"$tmp/secrets.list" || { echo "STOP: cannot list the Worker's secrets"; exit 1; }
has() { grep -q "\"$1\"" "$tmp/secrets.list"; }
has ALERT_EMAIL || ask ALERT_EMAIL "Email address for the alerts"
has TYPESAFE_API_KEY || ask TYPESAFE_API_KEY "TypeSafe API key for Jev (Enter to skip)"
node setup-lib.mjs secrets >"$tmp/new.json"
if [ "$(cat "$tmp/new.json")" != "{}" ]; then "$WRANGLER" secret bulk -c wrangler.deploy.jsonc <"$tmp/new.json"; fi
# Cloudflare has the database password now; no copy stays here.
rm -f out/db-password
has ALERT_EMAIL || grep -q '"ALERT_EMAIL":' "$tmp/new.json" || { echo "NOT FINISHED, still missing: ALERT_EMAIL"; exit 1; }
has TYPESAFE_API_KEY || grep -q '"TYPESAFE_API_KEY":' "$tmp/new.json" || echo "No Jev key: every unclear case is emailed."
echo "DONE"
