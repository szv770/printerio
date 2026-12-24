-- A login that can read and nothing else. setup.sh fills in __PASSWORD__ with a SCRAM-SHA-256 verifier (a one-way
-- fingerprint of the password, which the script generates and only Cloudflare keeps), so the filled file is safe to show.
-- Run it in Supabase: SQL Editor -> New query -> paste -> Run. Safe to run again (it then changes the password).
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'printio_backup') then create role printio_backup; end if;
end
$$;
alter role printio_backup with login password '__PASSWORD__' bypassrls connection limit 4;
-- Read every table (including the sign-in accounts in "auth"), now and in the future. bypassrls above lets it see
-- every row instead of only "its own".
grant pg_read_all_data to printio_backup;
alter role printio_backup set default_transaction_read_only = on;
alter role printio_backup set statement_timeout = '5min';

-- To remove it again later: drop role printio_backup;
