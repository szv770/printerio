#!/usr/bin/env bash
# LOCAL trial database for the Cloudflare build (docs/phase1-cloudflare-trial.md): Postgres, GoTrue, PostgREST in Docker
# (containers p1cf-*), no Realtime, no Storage. Never points at a real project; keys are made up on each "up".
#   tools/cf-trial/stack.sh up     start, apply supabase/migrations, seed, write apps/web/.dev.vars
#   tools/cf-trial/stack.sh down   remove what "up" started
set -euo pipefail
cd "$(dirname "$0")/../.."
work="${TMPDIR:-/tmp}/p1cf"
if [ "${1:-}" = down ]; then
  docker rm -f p1cf-db p1cf-auth p1cf-rest >/dev/null 2>&1 || true
  docker network rm p1cf-net >/dev/null 2>&1 || true
  [ -f "$work/front.pid" ] && kill "$(cat "$work/front.pid")" 2>/dev/null || true
  rm -rf "$work" apps/web/.dev.vars
  exit 0
fi
[ "${1:-}" = up ] || { echo "usage: $0 up|down"; exit 1; }
mkdir -p "$work"
secret="local-$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')"
jwt() { node -e 'const c=require("crypto"),b=o=>Buffer.from(JSON.stringify(o)).toString("base64url");const h=b({alg:"HS256",typ:"JWT"})+"."+b({role:process.argv[2],iss:"supabase",iat:1700000000,exp:2100000000});console.log(h+"."+c.createHmac("sha256",process.argv[1]).update(h).digest("base64url"))' "$secret" "$1"; }
anon=$(jwt anon); service=$(jwt service_role)
su() { docker exec -i -e PGPASSWORD=localtrialpw p1cf-db psql -q -h localhost -U "$1" -d postgres -v ON_ERROR_STOP=1; }

docker network create p1cf-net >/dev/null
docker run -d --name p1cf-db --network p1cf-net -p 127.0.0.1:58329:5432 -e POSTGRES_PASSWORD=localtrialpw supabase/postgres:17.6.1.106 >/dev/null
for _ in $(seq 60); do [ "$(docker inspect -f '{{.State.Health.Status}}' p1cf-db)" = healthy ] && break; sleep 2; done
su supabase_admin <<'SQL'
alter role authenticator with login password 'localtrialpw';
alter role supabase_auth_admin with login password 'localtrialpw';
create table if not exists storage.buckets (id text primary key, name text, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
create table if not exists storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
alter table storage.objects enable row level security;
create or replace function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
grant usage on schema storage to anon, authenticated, service_role;
grant all on storage.objects, storage.buckets to anon, authenticated, service_role;
create table if not exists realtime.messages (id uuid default gen_random_uuid(), extension text, topic text);
alter table realtime.messages enable row level security;
create or replace function realtime.topic() returns text language sql stable as $$ select current_setting('realtime.topic', true) $$;
grant usage on schema realtime to authenticated, service_role;
SQL
nohup node tools/cf-trial/front.mjs "$work" >"$work/front.log" 2>&1 &
echo $! >"$work/front.pid"
# Behind an HTTPS-inspecting proxy, give GoTrue its CA (needed only to reach Google's discovery page).
ca=(); [ -n "${CA_BUNDLE:-}" ] && ca=(-v "$CA_BUNDLE:/etc/ssl/certs/ca-certificates.crt:ro")
docker run -d --name p1cf-auth --network p1cf-net --add-host=host.docker.internal:host-gateway -p 127.0.0.1:58399:9999 "${ca[@]}" \
  -e API_EXTERNAL_URL=http://127.0.0.1:58321/auth/v1 -e GOTRUE_API_HOST=0.0.0.0 -e GOTRUE_API_PORT=9999 \
  -e GOTRUE_DB_DRIVER=postgres -e GOTRUE_DB_DATABASE_URL=postgres://supabase_auth_admin:localtrialpw@p1cf-db:5432/postgres \
  -e GOTRUE_SITE_URL=http://localhost:58300 -e 'GOTRUE_URI_ALLOW_LIST=http://localhost:*/**' \
  -e GOTRUE_JWT_SECRET="$secret" -e GOTRUE_JWT_EXP=3600 -e GOTRUE_JWT_AUD=authenticated -e GOTRUE_JWT_ADMIN_ROLES=service_role \
  -e GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated -e GOTRUE_EXTERNAL_EMAIL_ENABLED=true -e GOTRUE_MAILER_AUTOCONFIRM=false \
  -e GOTRUE_SMTP_HOST=host.docker.internal -e GOTRUE_SMTP_PORT=58325 -e GOTRUE_SMTP_ADMIN_EMAIL=noreply@example.test \
  -e GOTRUE_SMTP_MAX_FREQUENCY=1s -e GOTRUE_RATE_LIMIT_EMAIL_SENT=1000 \
  -e GOTRUE_MAILER_TEMPLATES_MAGIC_LINK=http://host.docker.internal:58326/magic-link.html \
  -e GOTRUE_EXTERNAL_GOOGLE_ENABLED=true -e GOTRUE_EXTERNAL_GOOGLE_CLIENT_ID=fake-client-id -e GOTRUE_EXTERNAL_GOOGLE_SECRET=fake \
  -e GOTRUE_EXTERNAL_GOOGLE_REDIRECT_URI=http://127.0.0.1:58321/auth/v1/callback supabase/gotrue:v2.177.0 >/dev/null
for _ in $(seq 30); do curl -sf -m 2 http://127.0.0.1:58321/auth/v1/health >/dev/null && break; sleep 1; done
for f in supabase/migrations/*.sql; do su postgres <"$f" >"$work/migration.log" 2>&1 || { echo "failed: $f"; cat "$work/migration.log"; exit 1; }; done
docker run -d --name p1cf-rest --network p1cf-net -p 127.0.0.1:58398:3000 \
  -e PGRST_DB_URI=postgres://authenticator:localtrialpw@p1cf-db:5432/postgres -e PGRST_DB_SCHEMAS=public -e PGRST_DB_ANON_ROLE=anon \
  -e PGRST_JWT_SECRET="$secret" -e PGRST_DB_EXTRA_SEARCH_PATH=public,extensions postgrest/postgrest:v12.2.12 >/dev/null
sleep 3
SERVICE_KEY="$service" node tools/cf-trial/seed.mjs
cat >apps/web/.dev.vars <<VARS
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:58321
NEXT_PUBLIC_SUPABASE_ANON_KEY=$anon
SUPABASE_SERVICE_ROLE_KEY=$service
NEXT_PUBLIC_APP_URL=http://localhost:58300
PRINTIO_CRON_SECRET=local-trial-cron-secret-not-real-000000000000
VARS
echo "Sign-in emails land in $work/mail.log. Now: cd apps/web && set -a && . ./.dev.vars && set +a && pnpm build:cf && pnpm start:cf --port 58300"
