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

# Count the rows that are really inside the file (this also proves the whole file can be read back).
pg_restore -a -f - "$work/db.dump" | awk '
  !copying && /^COPY .* FROM stdin;$/ { t = $2; gsub(/"/, "", t); rows[t] = 0; copying = 1; next }
  copying && $0 == "\\." { copying = 0; next }
  copying { rows[t]++ }
  END { for (t in rows) print t "\t" rows[t] }' | sort >"$work/counts.tsv"

tar -C "$work" -cf - db.dump extras.sql counts.tsv | age -r "$AGE_RECIPIENT"

version=$(psql --no-password -XAtq -c 'show server_version' "$DATABASE_URL")
awk -F'\t' -v v="$version" '
  BEGIN { printf "MANIFEST {\"server_version\":\"%s\",\"tables\":{", v }
  { printf "%s\"%s\":%d", (NR > 1 ? "," : ""), $1, $2 }
  END { print "}}" }' "$work/counts.tsv" >&2
