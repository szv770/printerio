#!/usr/bin/env bash
# School-server spike (docs/PLAN-SCHOOL-SERVERS.md step 1): plain Postgres 16 + PostgREST 12 + the minimal auth schema,
# every real migration, then supabase-js checks of RLS through PostgREST. Linux only, throwaway; nothing is installed
# system-wide and nothing touches the owner's PC or Supabase. Usage: ./run.sh /path/to/postgrest [workdir]
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
PGRST="${1:?path to the postgrest binary}"
WORK="${2:-$(mktemp -d -p /var/tmp printio-spike.XXXXXX)}"
PGBIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
PORT="${PORT:-54329}"
API_PORT="${API_PORT:-54330}"
SECRET="$(head -c 48 /dev/urandom | base64 | tr -d '/+=' | head -c 48)"   # fresh per run, never stored
AS=(); [ "$(id -u)" = 0 ] && AS=(runuser -u postgres --)
mkdir -p "$WORK/data"; chown -R postgres "$WORK" 2>/dev/null || true
"${AS[@]}" "$PGBIN/initdb" -D "$WORK/data" -U postgres -A trust >/dev/null
"${AS[@]}" "$PGBIN/pg_ctl" -D "$WORK/data" -o "-p $PORT -k $WORK -c listen_addresses=localhost" -l "$WORK/pg.log" -w start >/dev/null
cleanup() { kill "${API_PID:-0}" 2>/dev/null || true; "${AS[@]}" "$PGBIN/pg_ctl" -D "$WORK/data" -m fast stop >/dev/null 2>&1 || true; }
trap cleanup EXIT
PSQL=(psql -h localhost -p "$PORT" -U postgres -d postgres -v ON_ERROR_STOP=1 -q)
"${PSQL[@]}" -c "create extension if not exists pgcrypto" -f "$HERE/auth-schema.sql" >/dev/null
n=0; for f in "$REPO"/supabase/migrations/*.sql; do
  "${PSQL[@]}" -f "$f" >"$WORK/migrate.log" 2>&1 || { echo "MIGRATION FAILED: $(basename "$f")"; tail -5 "$WORK/migrate.log"; exit 1; }
  n=$((n+1)); done
echo "migrations applied: $n"
cat >"$WORK/pgrst.conf" <<CONF
db-uri = "postgres://authenticator:spike-only@localhost:$PORT/postgres"
db-schemas = "public"
db-anon-role = "anon"
jwt-secret = "$SECRET"
server-port = $API_PORT
server-host = "127.0.0.1"
CONF
"$PGRST" "$WORK/pgrst.conf" >"$WORK/pgrst.log" 2>&1 & API_PID=$!
for _ in $(seq 50); do curl -s -o /dev/null "http://127.0.0.1:$API_PORT/" && break; sleep 0.2; done
PSQL_URL="postgres://postgres@localhost:$PORT/postgres" API_URL="http://127.0.0.1:$API_PORT" JWT_SECRET="$SECRET" \
  node "$HERE/check.mjs"
