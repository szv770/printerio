-- The platform dashboard, step D1 (docs/PLAN-MANY-SCHOOLS.md sec 2). Only adds: the website from before this
-- migration keeps working. Re-runnable.
--
-- 1. Two more platform roles beside super_admin (the Owner): developer and secretary. They give NO new database
--    access: private.is_super_admin() is unchanged, and the dashboard reads through server code.
-- 2. Nobody can give themselves a role: the existing trigger now also covers inserting a profile row.
-- 3. Two read-only functions that do the dashboard's counting inside the database. Only the server (service_role)
--    may call them. They return server and printer states and numbers: never a document or a person.

alter table public.profiles drop constraint if exists profiles_platform_role_check;
alter table public.profiles add constraint profiles_platform_role_check
  check (platform_role in ('user', 'super_admin', 'developer', 'secretary'));

create or replace function private.prevent_platform_role_escalation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(auth.role(), 'anon') <> 'service_role' then
    if tg_op = 'INSERT' then
      -- The sign-up trigger inserts the default; anything else is somebody choosing their own role.
      if new.platform_role is distinct from 'user' then
        raise exception 'platform_role can only be changed by a service-role operation';
      end if;
    elsif new.platform_role is distinct from old.platform_role then
      raise exception 'platform_role can only be changed by a service-role operation';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_prevent_privilege_escalation on public.profiles;
create trigger profiles_prevent_privilege_escalation
  before insert or update on public.profiles
  for each row execute function private.prevent_platform_role_escalation();

-- One row per school for the "All schools" page. "Today" starts at midnight in the school's own time zone.
-- "Stuck" = waiting for the print server, or with it, and unchanged for 30 minutes.
create or replace function public.platform_school_overview(p_now timestamptz default now())
returns table (
  organization_id uuid,
  name text,
  members bigint,
  jobs_30d bigint,
  failed_today bigint,
  stuck bigint,
  servers jsonb,
  printers jsonb
)
language sql
stable
security invoker
set search_path = ''
as $$
  with zones as materialized (select z.name from pg_catalog.pg_timezone_names z),
  school as (
    select o.id, o.name,
      pg_catalog.date_trunc('day', p_now at time zone coalesce(z.name, 'UTC')) at time zone coalesce(z.name, 'UTC') as day_start
    from public.organizations o
    left join public.organization_settings s on s.organization_id = o.id
    left join zones z on z.name = s.timezone
  )
  select
    school.id,
    school.name,
    (select count(*) from public.organization_members m where m.organization_id = school.id and m.status = 'active'),
    (select count(*) from public.print_jobs j
      where j.organization_id = school.id and not j.is_test_print and j.created_at >= p_now - interval '30 days'),
    (select count(*) from public.print_jobs j
      where j.organization_id = school.id and not j.is_test_print and j.status = 'failed' and j.updated_at >= school.day_start),
    (select count(*) from public.print_jobs j
      where j.organization_id = school.id and not j.is_test_print
        and j.status in ('approved', 'claimed', 'downloading', 'downloaded', 'printing')
        and j.updated_at < p_now - interval '30 minutes'),
    coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'status', a.status, 'paused', a.paused, 'version', a.version, 'last_seen_at', a.last_seen_at,
        'web_state', a.web_update_status ->> 'state', 'web_at', a.web_update_status ->> 'at'))
      from public.agents a where a.organization_id = school.id), '[]'::jsonb),
    coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'status', p.status, 'status_code', p.status_code, 'last_status_at', p.last_status_at,
        'supplies', p.supplies, 'supplies_at', p.supplies_at))
      from public.printers p where p.organization_id = school.id), '[]'::jsonb)
  from school
$$;

-- One school, for its own page. failed_jobs carries the recorded error text so that the server can turn it into one
-- of a fixed list of kinds (apps/web/lib/job-failure.ts); the text itself never reaches the page.
create or replace function public.platform_school_detail(p_organization_id uuid, p_now timestamptz default now())
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'school', pg_catalog.to_jsonb(o),
    'servers', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', a.id, 'name', a.name, 'status', a.status, 'paused', a.paused, 'version', a.version,
          'last_seen_at', a.last_seen_at,
          'web_state', a.web_update_status ->> 'state', 'web_at', a.web_update_status ->> 'at') order by a.name)
        from public.agents a where a.organization_id = p_organization_id), '[]'::jsonb),
    'printers', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', p.id, 'name', p.name, 'model', p.model, 'status', p.status, 'status_code', p.status_code,
          'last_status_at', p.last_status_at, 'supplies', p.supplies, 'supplies_at', p.supplies_at) order by p.name)
        from public.printers p where p.organization_id = p_organization_id), '[]'::jsonb),
    'failed_jobs', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(f)) from (
          select j.updated_at as at, j.printer_id, j.error_message
          from public.print_jobs j
          where j.organization_id = p_organization_id and not j.is_test_print and j.status = 'failed'
            and j.updated_at >= p_now - interval '14 days'
          order by j.updated_at desc limit 200) f), '[]'::jsonb),
    'stuck_jobs', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(s)) from (
          select j.updated_at as at, j.printer_id, j.status
          from public.print_jobs j
          where j.organization_id = p_organization_id and not j.is_test_print
            and j.status in ('approved', 'claimed', 'downloading', 'downloaded', 'printing')
            and j.updated_at < p_now - interval '30 minutes'
          order by j.updated_at desc limit 50) s), '[]'::jsonb)
  )
  from (
    -- The same counts as the list, so the two pages can never disagree.
    select v.organization_id as id, v.name, v.members, v.jobs_30d, v.failed_today, v.stuck
    from public.platform_school_overview(p_now) v
    where v.organization_id = p_organization_id
  ) o
$$;

revoke all on function public.platform_school_overview(timestamptz) from public, anon, authenticated;
revoke all on function public.platform_school_detail(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.platform_school_overview(timestamptz) to service_role;
grant execute on function public.platform_school_detail(uuid, timestamptz) to service_role;
