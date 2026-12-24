-- One line per thing that must survive a restore. e2e.sh runs it on the source and the restored database and diffs.
set search_path = '';
select 'table ' || n.nspname || '.' || c.relname || ' rls=' || c.relrowsecurity || ' acl=' ||
       coalesce((select string_agg(x::text, ',' order by x::text) from unnest(c.relacl) x), 'default')
  from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ('public', 'private') and c.relkind in ('r', 'v', 'S') order by 1;
select 'column-acl ' || attrelid::regclass || '.' || attname || ' ' || attacl::text from pg_catalog.pg_attribute
  where attacl is not null and attrelid::regclass::text like 'public.%' order by 1;
select 'function ' || p.oid::regprocedure || ' definer=' || p.prosecdef || ' body=' || md5(p.prosrc) || ' acl=' ||
       coalesce((select string_agg(x::text, ',' order by x::text) from unnest(p.proacl) x), 'default')
  from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'private') order by 1;
select 'constraint ' || conrelid::regclass || ' ' || conname || ' ' || md5(pg_catalog.pg_get_constraintdef(oid))
  from pg_catalog.pg_constraint where connamespace::regnamespace::text in ('public', 'private') order by 1;
select 'index ' || indexdef from pg_catalog.pg_indexes where schemaname in ('public', 'private') order by 1;
select 'trigger ' || pg_catalog.pg_get_triggerdef(oid) from pg_catalog.pg_trigger where not tgisinternal
  and tgrelid::regclass::text ~ '^(public|private|auth)\.' order by 1;
select 'policy ' || schemaname || '.' || tablename || ' ' || policyname || ' ' || cmd || ' ' || roles::text || ' ' ||
       md5(coalesce(qual, '') || '|' || coalesce(with_check, '')) from pg_catalog.pg_policies order by 1;
select 'publication ' || schemaname || '.' || tablename from pg_catalog.pg_publication_tables order by 1;
select 'bucket ' || id || ' ' || public || ' ' || coalesce(file_size_limit, 0) from storage.buckets order by 1;
select 'default-acl ' || defaclrole::regrole || ' ' || coalesce(defaclnamespace::regnamespace::text, '-') || ' ' || defaclobjtype::text ||
       ' ' || (select string_agg(x::text, ',' order by x::text) from unnest(defaclacl) x)
  from pg_catalog.pg_default_acl where defaclrole::regrole::text = 'postgres' order by 1;
select 'data ' || id || ' ' || md5(u::text) from auth.users u order by 1;
select 'data profile ' || id || ' ' || md5(p::text) from public.profiles p order by 1;
select 'data job ' || id || ' ' || md5(j::text) from public.print_jobs j order by 1;
select 'data sequence ' || schemaname || '.' || sequencename || ' ' || coalesce(last_value, 0) from pg_catalog.pg_sequences
  where schemaname in ('public', 'private', 'auth') order by 1;
