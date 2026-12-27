-- Lets the watcher sign in. Run migration 0069 first. setup.sh fills in __PASSWORD__ with a SCRAM-SHA-256 verifier (a
-- one-way fingerprint of the password), so the filled file is safe to show. It gives no other right: 0069 lets this role
-- call the functions in the schema "watch" and nothing else.
-- Run it in Supabase: SQL Editor -> New query -> paste -> Run. Safe to run again (it then changes the password).
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'printio_watch') then
    raise exception 'run supabase/migrations/0069_early_warnings.sql first';
  end if;
end
$$;
alter role printio_watch with login password '__PASSWORD__' connection limit 10;
alter role printio_watch set statement_timeout = '10s';

-- To stop it again: alter role printio_watch nologin;
