#!/usr/bin/env bash
# Sets up the nightly backup on Cloudflare: bucket, its delete rules and locks, the Worker, its secrets. Safe to run again.
# Prints no secret. How-to and token permissions: docs/backup-restore.md.
#
# Needs: CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, Node 22+, and Docker (not with --skip-deploy).
# First run also: AGE_RECIPIENT (the owner's PUBLIC key), ALERT_EMAIL, SUPABASE_POOLER_URL (session pooler, no password).
# Optional: DB_CA_CERT_FILE, HEARTBEAT_URL.
#   --rotate-db-password   make a new database password (then run the new SQL)
#   --skip-deploy          Workers Builds deploys the code; do only the bucket and the secrets
set -euo pipefail
cd "$(dirname "$0")"
rotate=0; deploy=1
for arg in "$@"; do
  case $arg in
    --rotate-db-password) rotate=1 ;;
    --skip-deploy) deploy=0 ;;
    *) sed -n '2,9p' setup.sh; exit 2 ;;
  esac
done
: "${CLOUDFLARE_API_TOKEN:?is not set}" "${CLOUDFLARE_ACCOUNT_ID:?is not set}"
export WRANGLER_SEND_METRICS=false
BUCKET=printio-backups
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
if [ -z "${WRANGLER:-}" ]; then
  [ -x node_modules/.bin/wrangler ] || npm ci --no-audit --no-fund
  WRANGLER=node_modules/.bin/wrangler
fi
# Behind a build proxy (cloud sandboxes), image builds need the host network and the proxy settings.
if [ "$deploy" = 1 ] && [ -n "${HTTPS_PROXY:-}" ] && [ -z "${WRANGLER_DOCKER_BIN:-}" ]; then
  export WRANGLER_DOCKER_BIN="$PWD/docker-behind-proxy.sh"
fi

echo "1/4 bucket $BUCKET"
"$WRANGLER" r2 bucket info "$BUCKET" >/dev/null 2>&1 || "$WRANGLER" r2 bucket create "$BUCKET"

echo "2/4 delete rules and locks"
day=86400
cat >"$tmp/lifecycle.json" <<JSON
{"rules":[
 {"id":"daily","enabled":true,"conditions":{"prefix":"daily/"},"deleteObjectsTransition":{"condition":{"type":"Age","maxAge":$((31 * day))}}},
 {"id":"monthly","enabled":true,"conditions":{"prefix":"monthly/"},"deleteObjectsTransition":{"condition":{"type":"Age","maxAge":$((366 * day))}}},
 {"id":"unfinished-uploads","enabled":true,"conditions":{"prefix":""},"abortMultipartUploadsTransition":{"condition":{"type":"Age","maxAge":$((7 * day))}}}
]}
JSON
cat >"$tmp/lock.json" <<JSON
{"rules":[
 {"id":"daily","enabled":true,"prefix":"daily/","condition":{"type":"Age","maxAgeSeconds":$((30 * day))}},
 {"id":"monthly","enabled":true,"prefix":"monthly/","condition":{"type":"Age","maxAgeSeconds":$((365 * day))}}
]}
JSON
"$WRANGLER" r2 bucket lifecycle set "$BUCKET" --file "$tmp/lifecycle.json" --force
"$WRANGLER" r2 bucket lock set "$BUCKET" --file "$tmp/lock.json" --force

if [ "$deploy" = 1 ]; then echo "3/4 deploy"; "$WRANGLER" deploy; else echo "3/4 deploy skipped"; fi

echo "4/4 secrets"
# If this list cannot be read, stop: guessing "no password yet" would break a working setup.
"$WRANGLER" secret list >"$tmp/secrets.list" || { echo "STOP: cannot list the Worker's secrets (is it deployed?)"; exit 1; }
has() { grep -q "\"$1\"" "$tmp/secrets.list"; }
sql=""; sql_out=""
if [ "$rotate" = 1 ] || ! has DATABASE_URL; then
  mkdir -p out; sql=sql/create-backup-login.sql; sql_out=out/backup-login.sql
fi
node setup-lib.mjs "$sql" "$sql_out" >"$tmp/new.json"
if [ "$(cat "$tmp/new.json")" != "{}" ]; then "$WRANGLER" secret bulk <"$tmp/new.json"; fi

missing=""
for name in DATABASE_URL AGE_RECIPIENT ALERT_EMAIL; do
  has $name || grep -q "\"$name\":" "$tmp/new.json" || missing="$missing $name"
done
[ -z "$sql_out" ] || echo "NOW run $PWD/$sql_out in Supabase's SQL editor (it holds no password)."
[ -z "$missing" ] || { echo "NOT FINISHED, still missing:$missing"; exit 1; }
echo "DONE"
