-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> replace the password -> Run.
-- Creates a login that can read and nothing else. Choose a long password of letters and digits only
-- (no @ : / ? # characters, so it can go into the connection address as it is).
create role printio_backup with login password 'REPLACE-WITH-A-LONG-PASSWORD' bypassrls connection limit 4;
-- Read every table (including the sign-in accounts in "auth"), now and in the future. bypassrls above lets it see
-- every row instead of only "its own".
grant pg_read_all_data to printio_backup;
alter role printio_backup set default_transaction_read_only = on;
alter role printio_backup set statement_timeout = '5min';

-- To remove it again later: drop role printio_backup;
