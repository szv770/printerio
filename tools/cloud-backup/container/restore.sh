#!/usr/bin/env bash
# restore verify   FILE KEYFILE               prove a copy can be restored (throwaway database inside this container)
# restore supabase FILE KEYFILE DB_URL        put a copy into a NEW, EMPTY Supabase project
# restore check    DIR                        the same proof on an unpacked copy (backup.sh runs this every night)
set -euo pipefail
umask 077
usage() { sed -n '2,3p' "$(readlink -f "$0")"; exit 2; }

counts_sql="select n.nspname||'.'||c.relname || chr(9) ||
  (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where c.relkind in ('r','p') and not c.relispartition and n.nspname in ('public','private','auth','supabase_migrations')"

compare() { # $1 = database url, $2 = unpacked copy, $3 = table to leave out
  psql -XAtq -v ON_ERROR_STOP=1 -c "$counts_sql" "$1" | sort >"$scratch/restored.tsv"
  local bad=0 table rows got total=0 tables=0
  while IFS=$'\t' read -r table rows; do
    [ "$table" = "${3:-}" ] && continue
    got=$(awk -F'\t' -v t="$table" '$1 == t { print $2 }' "$scratch/restored.tsv")
    [ "$got" = "$rows" ] || { echo "MISMATCH $table: copy has $rows rows, restored database has ${got:-no table}"; bad=1; }
    total=$((total + rows)); tables=$((tables + 1))
  done <"$2/counts.tsv"
  [ "$bad" = 0 ] || { echo "RESULT: FAIL"; return 1; }
  echo "RESULT: PASS ($tables tables, $total rows match)"
}

as_postgres() { if command -v gosu >/dev/null; then gosu postgres "$@"; else su-exec postgres "$@"; fi; }

# Restore the unpacked copy in $1 into a database that exists only for this check, and compare the row counts.
check() (
  src=$1
  scratch=$(mktemp -d)
  trap 'as_postgres pg_ctl -D "$scratch/pg" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$scratch"' EXIT
  chown postgres "$scratch"
  as_postgres initdb -D "$scratch/pg" -U postgres -A trust --encoding=UTF8 --locale=C >/dev/null
  as_postgres pg_ctl -D "$scratch/pg" -o "-k $scratch -c listen_addresses=''" -l "$scratch/pg.log" -w start >/dev/null
  url="postgresql://postgres@/postgres?host=$scratch"
  # Just enough of Supabase for every statement in the copy to apply.
  psql -Xq -v ON_ERROR_STOP=1 "$url" <<'SQL'
create role anon; create role authenticated; create role service_role; create role authenticator;
create role supabase_admin; create role supabase_auth_admin; create role dashboard_user;
SQL
  # The extensions the live database has. Supabase's own ones do not exist here and are skipped.
  psql -Xq -f "$src/extensions.sql" "$url" >/dev/null 2>&1 || true
  psql -Xq -v ON_ERROR_STOP=1 -c "drop schema public" "$url"
  pg_restore --no-owner --no-privileges --exit-on-error -d "$url" "$src/db.dump"
  compare "$url" "$src"
)

mode=${1:-}
if [ "$mode" = check ]; then [ -f "${2:-}/db.dump" ] || usage; check "$2"; exit; fi

file=${2:-}; key=${3:-}
[[ "$mode" =~ ^(verify|supabase)$ && -f "$file" && -f "$key" ]] || usage
work=$(mktemp -d); scratch=$work; trap 'rm -rf "$work"' EXIT
age -d -i "$key" "$file" | tar -C "$work" -xf -
if [ "$mode" = verify ]; then check "$work"; exit; fi

url=${4:?"the new project's database address is missing"}
existing=$(psql -XAtq -v ON_ERROR_STOP=1 "$url" -c "select
  (select count(*) from pg_tables where schemaname = 'public') + (select count(*) from auth.users)")
[ "$existing" = 0 ] || { echo "STOP: this database is not empty. Restore only into a brand-new project."; exit 1; }
pg_restore -l "$work/db.dump" >"$work/all.list"
# Triggers on auth tables that call Printio's own functions (the sign-up trigger) must come back; Supabase's own are there already.
grep -E '^[0-9]+; [0-9]+ [0-9]+ TRIGGER auth ' "$work/all.list" >"$work/triggers.list" || true
ours=""
while read -r line; do
  printf '%s\n' "$line" >"$work/one.list"
  if pg_restore -L "$work/one.list" -f - "$work/db.dump" | grep -qE 'EXECUTE (FUNCTION|PROCEDURE) (public|private)\.'; then
    ours="$ours ${line%%;*};"
  fi
done <"$work/triggers.list"

# The new project already has the auth tables: take only their rows. It also already has the public schema.
awk -v ours="$ours" '
  /^;/ { print; next }
  { id = " " $1 }
  $4 == "TRIGGER" && $5 == "auth" { if (index(ours " ", id " ")) print; next }
  $4 == "TABLE" && $5 == "DATA" && $6 == "auth" { if ($7 != "schema_migrations") print; next }
  $4 == "SEQUENCE" && $5 == "SET" && $6 == "auth" { print; next }
  / (SCHEMA - (auth|public)|SCHEMA auth|FK CONSTRAINT auth) / { next }
  $0 ~ /^[0-9]+; [0-9]+ [0-9]+ ([A-Z]+ )+auth / { next }
  $4 == "DEFAULT" && $5 == "ACL" && $NF == "supabase_admin" { next }
  { print }' "$work/all.list" >"$work/use.list"

# A new project hands anon/authenticated rights on every new table by itself. Switch that off first, so the restored
# tables get exactly the rights the old ones had (the copy puts the old defaults back at the end).
psql -Xq -v ON_ERROR_STOP=1 "$url" <<'SQL'
alter default privileges in schema public revoke all on tables from anon, authenticated, service_role;
alter default privileges in schema public revoke all on sequences from anon, authenticated, service_role;
alter default privileges in schema public revoke all on functions from anon, authenticated, service_role;
drop schema if exists supabase_migrations cascade;
SQL
psql -Xq -f "$work/extensions.sql" "$url" >/dev/null 2>&1 || true # any extension the old project had on top of the usual ones
# replica: do not fire triggers or check links row by row while loading (Supabase allows this only as a SET statement, so
# the copy is turned into SQL and run with psql). One transaction: all of it or nothing.
pg_restore --no-owner -L "$work/use.list" -f "$work/restore.sql" "$work/db.dump"
psql -Xq -v ON_ERROR_STOP=1 --single-transaction -c "set session_replication_role = replica" \
  -f "$work/restore.sql" "$url" >/dev/null
psql -Xq -v ON_ERROR_STOP=1 --single-transaction -f "$work/extras.sql" "$url" >/dev/null
compare "$url" "$work" auth.schema_migrations
