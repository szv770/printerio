-- Exact row count of every table in the backed-up schemas, one "schema.table,count" line each (psql -At -F ,).
-- run-backup.ps1 runs it against the live database right after each dump; restore-test.ps1 runs it against the restored copy.
select n.nspname || '.' || c.relname,
       (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where c.relkind in ('r', 'p')
  and not c.relispartition
  and n.nspname in ('public', 'private', 'auth', 'storage', 'supabase_migrations')
order by 1;
