-- Printio settings that live in Supabase-owned schemas, which the dump does not include: storage buckets, the security
-- rules on storage and realtime, and the realtime publication. Prints SQL that puts them back. (The sign-up trigger on
-- auth.users is inside the dump itself.)
set search_path = '';
select 'set client_min_messages = warning;';

select format('insert into storage.buckets (id, name, public, file_size_limit) values (%L, %L, %L, %L) on conflict (id) do nothing;',
              id, name, public, file_size_limit)
from storage.buckets order by id;

select format('drop policy if exists %1$I on %2$I.%3$I;', policyname, schemaname, tablename) || E'\n' ||
       format('create policy %I on %I.%I as %s for %s to %s', policyname, schemaname, tablename, permissive, cmd,
              (select string_agg(case when r = 'public' then 'public' else quote_ident(r) end, ', ') from unnest(roles) r)) ||
       coalesce(' using (' || qual || ')', '') || coalesce(' with check (' || with_check || ')', '') || ';'
from pg_catalog.pg_policies where schemaname in ('storage', 'realtime') order by schemaname, tablename, policyname;

select format('alter publication %I add table %I.%I;', pubname, schemaname, tablename)
from pg_catalog.pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' order by tablename;
