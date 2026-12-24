#!/usr/bin/env bash
# The whole chain on this machine, with made-up data: a local Supabase-like database -> this Worker under `wrangler dev` ->
# the container running pg_dump -> local R2 -> download -> restore into a fresh database -> compare.
# Needs Docker, Node 22+, `npm install` in this folder. Touches no live system. Takes a few minutes.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd); cd "$here"
work=$(mktemp -d); net=pbk-e2e; port=${PORT:-55432}
PG=supabase/postgres:17.6.1.106; AUTH=supabase/gotrue:v2.177.0
wrangler_pid=""
cleanup() {
  [ -n "$wrangler_pid" ] && kill -- "-$wrangler_pid" 2>/dev/null || true # its whole process group
  docker rm -f pbk-src pbk-dst >/dev/null 2>&1 || true; docker network rm $net >/dev/null 2>&1 || true
  rm -rf "$work" .dev.vars .wrangler
}
trap cleanup EXIT
say() { printf '\n== %s\n' "$*"; }
check() { if eval "$2"; then echo "ok: $1"; else echo "FAILED: $1"; exit 1; fi; }

as() { local db=$1 user=$2; shift 2; docker exec -i -e PGPASSWORD=pw "$db" psql -h localhost -U "$user" -d postgres -v ON_ERROR_STOP=1 -q "$@"; }
project() { # $1 = container name, rest = extra docker options: a new, empty Supabase-like project
  local name=$1; shift
  docker run -d --name "$name" --network $net -e POSTGRES_PASSWORD=pw "$@" $PG >/dev/null
  until docker logs "$name" 2>&1 | grep -q "PostgreSQL init process complete"; do sleep 1; done
  until docker exec "$name" pg_isready -q -h localhost; do sleep 1; done; sleep 2
  as "$name" supabase_admin -c "alter role supabase_auth_admin password 'pw'"
  docker run --rm --network $net -e GOTRUE_DB_DRIVER=postgres -e GOTRUE_SITE_URL=http://localhost -e API_EXTERNAL_URL=http://localhost \
    -e GOTRUE_DB_DATABASE_URL="postgres://supabase_auth_admin:pw@$name:5432/postgres" \
    -e GOTRUE_JWT_SECRET=test-only-secret-test-only-secret-123 $AUTH auth migrate >/dev/null 2>&1
  as "$name" supabase_admin <test/supabase-stubs.sql
}

say "source database: real auth schema, every repo migration, made-up rows"
docker network create $net >/dev/null
project pbk-src -p "$port:5432"
for f in ../../supabase/migrations/*.sql; do as pbk-src postgres <"$f" >"$work/mig.log" 2>&1 || { tail "$work/mig.log"; echo "$f"; exit 1; }; done
as pbk-src postgres <test/seed.sql
sed 's/REPLACE-WITH-A-LONG-PASSWORD/readonlytestpw123/' sql/create-backup-login.sql | as pbk-src postgres
denied=$(docker exec -e PGPASSWORD=readonlytestpw123 pbk-src psql -h localhost -U printio_backup -d postgres -At \
  -c "set default_transaction_read_only=off" -c "delete from public.print_jobs" 2>&1 || true)
check "the backup login cannot delete, even with read-only switched off" 'grep -q "permission denied" <<<"$denied"'

say "keys"
# Behind a build proxy (cloud sandboxes), image builds need the host network. Harmless to skip on a normal machine.
if [ -n "${HTTPS_PROXY:-}" ]; then
  printf '#!/bin/sh\nif [ "$1" = build ]; then shift; exec %s build --network host "$@"; fi\nexec %s "$@"\n' \
    "$(command -v docker)" "$(command -v docker)" >"$work/docker"
  chmod +x "$work/docker"; export WRANGLER_DOCKER_BIN="$work/docker"
fi
"${WRANGLER_DOCKER_BIN:-docker}" build -q -t pbk:e2e container >/dev/null
docker run --rm --entrypoint age-keygen pbk:e2e >"$work/key.txt" 2>/dev/null
recipient=$(sed -n 's/^# public key: //p' "$work/key.txt")

say "the Worker and its container (wrangler dev)"
cat >.dev.vars <<VARS
DATABASE_URL="postgresql://printio_backup:readonlytestpw123@172.17.0.1:$port/postgres"
DB_SSLMODE="disable"
AGE_RECIPIENT="$recipient"
ALERT_EMAIL="owner@example.test"
VARS
rm -rf .wrangler
setsid node_modules/.bin/wrangler dev --test-scheduled --port 8799 >"$work/dev.log" 2>&1 &
wrangler_pid=$!
for _ in $(seq 180); do grep -q "Ready on" "$work/dev.log" && break; kill -0 $wrangler_pid || break; sleep 1; done
grep -q "Ready on" "$work/dev.log" || { cat "$work/dev.log"; exit 1; }
cron() { curl -sS --noproxy '*' -m 600 "http://localhost:8799/__scheduled?cron=$(sed 's/ /+/g' <<<"$1")"; echo; }
emails() { grep -c "send_email binding called" "$work/dev.log" || true; }

cron "17 13 * * *"; sleep 3
check "watchdog emails when there is no copy at all" '[ "$(emails)" = 1 ]'
cron "17 7 * * *"; sleep 3
key=$(grep -o '"key":"daily/[^"]*"' "$work/dev.log" | tail -1 | cut -d'"' -f4)
[ -n "$key" ] || { cat "$work/dev.log"; exit 1; }
check "a good copy is saved ($key) and the first one is announced" '[[ $key != *SUSPECT* ]] && [ "$(emails)" = 2 ]'
cron "17 13 * * *"; sleep 3
# (A healthy watchdog only writes on Sundays.)
check "watchdog is quiet after a good copy" '[ "$(emails)" = $([ "$(date -u +%u)" = 7 ] && echo 3 || echo 2) ]'
before=$(emails)

get() { npx wrangler r2 object get "printio-backups/$1" --local --file "$2" >/dev/null 2>&1; }
get "$key" "$work/copy.tar.age"
get "monthly/${key#daily/}" "$work/monthly.tar.age"
check "the month's first copy is also kept under monthly/" 'cmp -s "$work/copy.tar.age" "$work/monthly.tar.age"'
check "the stored file is encrypted" 'head -c 21 "$work/copy.tar.age" | grep -q age-encryption.org'
docker run --rm --entrypoint age-keygen pbk:e2e >"$work/other.txt" 2>/dev/null
check "another key cannot open it" '! docker run --rm -v "$work:/b" pbk:e2e restore verify /b/copy.tar.age /b/other.txt >/dev/null 2>&1'

say "restore drill (the command the owner runs)"
docker run --rm -v "$work:/b" pbk:e2e restore verify /b/copy.tar.age /b/key.txt | tee "$work/verify.log"
check "drill passes" 'grep -q "RESULT: PASS" "$work/verify.log"'

say "disaster restore into a new Supabase-like project"
project pbk-dst
docker run --rm --network $net -v "$work:/b" pbk:e2e restore supabase /b/copy.tar.age /b/key.txt postgresql://postgres:pw@pbk-dst:5432/postgres
for db in pbk-src pbk-dst; do as "$db" supabase_admin -At <test/fingerprint.sql >"$work/$db.fp"; done
echo "compared $(wc -l <"$work/pbk-src.fp") lines of structure, rights and contents"
check "restored database matches the source exactly" 'diff "$work/pbk-src.fp" "$work/pbk-dst.fp"'
as pbk-dst postgres -c "insert into auth.users (id, email) values ('99999999-0000-4000-8000-000000000000', 'new@example.test')"
check "the sign-up trigger works after restore" \
  '[ "$(as pbk-dst postgres -At -c "select count(*) from public.profiles where email = '\''new@example.test'\''")" = 1 ]'
again=$(docker run --rm --network $net -v "$work:/b" pbk:e2e restore supabase /b/copy.tar.age /b/key.txt postgresql://postgres:pw@pbk-dst:5432/postgres 2>&1 || true)
check "restore refuses a database that is not empty" 'grep -q "not empty" <<<"$again"'

say "bad nights"
as pbk-src postgres -c "delete from public.print_jobs; delete from public.organization_members"
cron "17 7 * * *"; sleep 3
check "an emptied table is flagged, saved as SUSPECT, and emailed" \
  'grep -q "SUSPECT.tar.age" "$work/dev.log" && [ "$(emails)" = $((before + 1)) ]'
docker stop pbk-src >/dev/null
cron "17 7 * * *"; sleep 3
check "an unreachable database is emailed" '[ "$(emails)" = $((before + 2)) ]'

say "ALL PASSED"
