-- What a real Supabase project has beside the auth tables (those come from Supabase's own auth server, see e2e.sh):
-- just enough of the storage and realtime tables for the migrations and the restore.
create table if not exists storage.buckets (id text primary key, name text, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
create table if not exists storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
alter table storage.objects enable row level security;
create or replace function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
create table if not exists realtime.messages (id uuid default gen_random_uuid(), extension text, topic text);
alter table realtime.messages enable row level security;
create or replace function realtime.topic() returns text language sql stable as $$ select current_setting('realtime.topic', true) $$;
alter table storage.buckets owner to postgres;
alter table storage.objects owner to postgres;
alter table realtime.messages owner to postgres;
grant usage on schema realtime to authenticated, service_role;
grant create, usage on schema storage, realtime to postgres;
do $$ begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then create publication supabase_realtime; end if;
end $$;
alter publication supabase_realtime owner to postgres;
