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
  rm -rf "$work" .dev.vars .wrangler out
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
# Bigger than the real database (22 MB), so time and memory are measured on something honest.
as pbk-src postgres -c "insert into public.audit_logs (organization_id, action, target_type, metadata)
  select '10000000-0000-4000-8000-000000000001', 'test', 'test', jsonb_build_object('n', i, 'x', md5(i::text) || md5((-i)::text))
  from generate_series(1, 60000) i"
echo "source database size: $(as pbk-src postgres -At -c "select pg_size_pretty(pg_database_size('postgres'))")"

say "keys and the image"
# Behind a build proxy (cloud sandboxes), image builds need the host network.
if [ -n "${HTTPS_PROXY:-}" ]; then export WRANGLER_DOCKER_BIN="$here/docker-behind-proxy.sh"; fi
"${WRANGLER_DOCKER_BIN:-docker}" build -q -t pbk:e2e container >/dev/null
docker run --rm --entrypoint age-keygen pbk:e2e >"$work/key.txt" 2>/dev/null
recipient=$(sed -n 's/^# public key: //p' "$work/key.txt")

say "setup.sh (with a fake wrangler) and the SQL it writes"
mkdir "$work/fake"
CLOUDFLARE_API_TOKEN=fake CLOUDFLARE_ACCOUNT_ID=fake FAKE_DIR="$work/fake" WRANGLER="$here/test/fake-wrangler.mjs" \
  AGE_RECIPIENT="$recipient" ALERT_EMAIL=owner@example.test \
  SUPABASE_POOLER_URL="postgresql://postgres@172.17.0.1:$port/postgres" bash setup.sh >/dev/null
url=$(node -p 'require(process.argv[1]).DATABASE_URL' "$work/fake/secrets.json")
pass=$(node -p 'new URL(process.argv[1]).password' "$url")
as pbk-src postgres <out/backup-login.sql
as pbk-src postgres <out/backup-login.sql # running it twice is fine
login() { docker run --rm --network $net -e PGPASSWORD="$1" --entrypoint psql pbk:e2e -h pbk-src -U printio_backup -d postgres -At "${@:2}" 2>&1; }
check "Postgres 17 accepts the password fingerprint and the generated password logs in" '[ "$(login "$pass" -c "select 1")" = 1 ]'
check "a wrong password does not" '! login wrong -c "select 1" >/dev/null'
denied=$(login "$pass" -c "set default_transaction_read_only=off" -c "delete from public.print_jobs" || true)
check "the backup login cannot delete, even with read-only switched off" 'grep -q "permission denied" <<<"$denied"'

say "a whole night inside the limits of the Cloudflare \"basic\" size (1 GiB, 1/4 vCPU)"
docker run --rm --network $net --memory=1g --memory-swap=1g --cpus=0.25 --entrypoint bash \
  -e DATABASE_URL="postgresql://printio_backup:$pass@pbk-src:5432/postgres" -e AGE_RECIPIENT="$recipient" -e PGSSLMODE=disable \
  pbk:e2e -c 's=$(date +%s.%N); bash /app/backup.sh >/tmp/copy; e=$(date +%s.%N)
    echo "seconds=$(echo "$e - $s" | bc) peak_bytes=$(cat /sys/fs/cgroup/memory.peak /sys/fs/cgroup/memory/memory.max_usage_in_bytes 2>/dev/null) cpu_ns=$(cat /sys/fs/cgroup/cpuacct/cpuacct.usage 2>/dev/null || awk "/usage_usec/{print \$2*1000}" /sys/fs/cgroup/cpu.stat) file_bytes=$(stat -c %s /tmp/copy)"' \
  2>"$work/basic.err" | tee "$work/basic.log"
check "it fits, restore test included" 'grep -q "\"restore_tested\":true" "$work/basic.err" && grep -q peak_bytes "$work/basic.log"'

say "the Worker and its container (wrangler dev)"
cat >.dev.vars <<VARS
DATABASE_URL="$url"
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
counts() { get "${1%.tar.age}.counts.json" "$work/counts.json"; cat "$work/counts.json"; }
check "the night's own restore test passed and is recorded" 'counts "$key" | grep -q "\"restore_tested\": true"'
listing=$(docker run --rm -v "$work:/b" --entrypoint sh pbk:e2e -c "age -d -i /b/key.txt /b/copy.tar.age | tar -tvf -")
check "the owner's check (open with the key, list only) shows the files" 'grep -q db.dump <<<"$listing" && grep -q counts.tsv <<<"$listing"'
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
# Something the restore cannot recreate: a rule for a database role that exists only on the source.
as pbk-src postgres -c "create role only_here; create policy only_here on public.printers for select to only_here using (true)"
cron "17 7 * * *"; sleep 3
bad=$(grep -o '"key":"daily/[^"]*"' "$work/dev.log" | tail -1 | cut -d'"' -f4)
check "a failed restore test: file still stored, marked SUSPECT, emailed with the reason" \
  '[[ $bad == *SUSPECT* ]] && get "$bad" "$work/bad.tar.age" && [ "$(emails)" = $((before + 1)) ] && grep -q "the restore test failed: .*ERROR" "$work/dev.log"'
check "and recorded as not tested" 'counts "$bad" | grep -q "\"restore_tested\": false"'
grep -o "the restore test failed: [^\"]*" "$work/dev.log" | head -1
as pbk-src postgres -c "drop policy only_here on public.printers; drop role only_here"
before=$(emails)
as pbk-src postgres -c "delete from public.print_jobs; delete from public.organization_members"
cron "17 7 * * *"; sleep 3
check "an emptied table is flagged, saved as SUSPECT, and emailed" \
  'grep -q "SUSPECT.tar.age" "$work/dev.log" && [ "$(emails)" = $((before + 1)) ]'
docker stop pbk-src >/dev/null
cron "17 7 * * *"; sleep 3
check "an unreachable database is emailed" '[ "$(emails)" = $((before + 2)) ]'

say "ALL PASSED"
