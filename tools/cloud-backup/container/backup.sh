#!/usr/bin/env bash
# Runs inside the container. Writes the encrypted backup to stdout and one "MANIFEST {json}" line to stderr.
set -euo pipefail
umask 077
: "${DATABASE_URL:?}" "${AGE_RECIPIENT:?}"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export PGCONNECT_TIMEOUT=30
if [ -n "${DB_CA_CERT:-}" ]; then
  printf '%s\n' "$DB_CA_CERT" >"$work/ca.crt"
  export PGSSLMODE=verify-full PGSSLROOTCERT="$work/ca.crt"
else
  export PGSSLMODE="${PGSSLMODE:-require}"
fi

pg_dump --no-password -Fc -n public -n private -n auth -n supabase_migrations -f "$work/db.dump" "$DATABASE_URL"
psql --no-password -XAtq -v ON_ERROR_STOP=1 -f /app/extras.sql "$DATABASE_URL" >"$work/extras.sql"

psql --no-password -XAtq -v ON_ERROR_STOP=1 -c "select format('create schema if not exists %I; create extension if not exists %I schema %I;', n.nspname, e.extname, n.nspname)
  from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname <> 'plpgsql' order by e.extname" "$DATABASE_URL" >"$work/extensions.sql"

# Count the rows that are really inside the file (this also proves the whole file can be read back).
pg_restore -a -f - "$work/db.dump" | awk '
  !copying && /^COPY .* FROM stdin;$/ { t = $2; gsub(/"/, "", t); rows[t] = 0; copying = 1; next }
  copying && $0 == "\\." { copying = 0; next }
  copying { rows[t]++ }
  END { for (t in rows) print t "\t" rows[t] }' | sort >"$work/counts.tsv"

# Prove tonight's copy restores, before it is locked: afterwards only the owner's key can open it.
tested=true; reason=""
if ! output=$(timeout 300 bash /app/restore.sh check "$work" 2>&1); then
  tested=false
  # This goes into an email, so anything quoted or bracketed (it could be a person's data) is blanked.
  reason=$({ grep -E 'MISMATCH|ERROR|error:' <<<"$output" || tail -n 1 <<<"$output"; } | head -n 3 |
    sed -E "s/\"[^\"]*\"/\"...\"/g; s/'[^']*'/'...'/g; s/\([^)]*\)/(...)/g" | tr '\n' ' ' | tr -d '\\"[:cntrl:]' | cut -c1-300)
  reason=${reason:-the restore did not finish within 5 minutes}
fi

tar -C "$work" -cf - db.dump extensions.sql extras.sql counts.tsv | age -r "$AGE_RECIPIENT"

version=$(psql --no-password -XAtq -c 'show server_version' "$DATABASE_URL")
REASON=$reason awk -F'\t' -v v="$version" -v tested="$tested" '
  BEGIN { printf "MANIFEST {\"server_version\":\"%s\",\"restore_tested\":%s,\"restore_error\":\"%s\",\"tables\":{", v, tested, ENVIRON["REASON"] }
  { printf "%s\"%s\":%d", (NR > 1 ? "," : ""), $1, $2 }
  END { print "}}" }' "$work/counts.tsv" >&2
