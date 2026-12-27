-- 0069_early_warnings.sql
-- "Know before they do" (docs/PLAN-MANY-SCHOOLS.md, step D3). A small Cloudflare Worker (tools/health-watch) looks every
-- five minutes, also when a school's own computer is off. Only adds: the website from before this keeps working. Re-runnable.
--
--   health_problems - one row per problem, open until it is solved. No person, no document, no raw error text.
--   health_watch    - one row: when the Worker last looked, and what Jev (the AI that judges unclear cases) used today.
--
-- The Worker signs in as printio_watch, which can call the functions in the schema "watch" and nothing else: no table,
-- no other function. The schema is not offered by the Data API. The role cannot sign in until it is given a password.

create table if not exists public.health_problems (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  kind text not null check (kind in ('server_offline', 'server_restarting', 'update_failed', 'jobs_stuck', 'jobs_failing', 'printer')),
  -- Who has to act: the school (paper, a jam, a cable) or the Printio team.
  audience text not null check (audience in ('school', 'team')),
  -- A fixed rule, Jev, or "Jev did not answer or was not sure, so the team is told".
  decided_by text not null check (decided_by in ('rule', 'jev', 'unsure')),
  developer_chance numeric(4, 3) check (developer_chance between 0 and 1),
  -- What was seen: states, numbers and the fixed failure kinds only.
  facts jsonb not null default '{}'::jsonb check (jsonb_typeof(facts) = 'object' and pg_column_size(facts) <= 4096),
  opened_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  solved_at timestamptz,
  told_at timestamptz,
  solved_told_at timestamptz,
  taken_at timestamptz,
  taken_by uuid references public.profiles (id) on delete set null
);
create unique index if not exists health_problems_one_open_idx on public.health_problems (organization_id, kind) where solved_at is null;
create index if not exists health_problems_org_idx on public.health_problems (organization_id, opened_at desc);
create index if not exists health_problems_taken_by_idx on public.health_problems (taken_by) where taken_by is not null;

create table if not exists public.health_watch (
  id boolean primary key default true check (id),
  last_run_at timestamptz,
  jev_day date,
  jev_calls int not null default 0,
  jev_tokens bigint not null default 0,
  jev_failed int not null default 0
);
insert into public.health_watch (id) values (true) on conflict (id) do nothing;

alter table public.health_problems enable row level security;
alter table public.health_watch enable row level security;
revoke all on public.health_problems, public.health_watch from public, anon, authenticated, service_role;
-- The school's admin reads their own; the website server reads all and can only record "I'm on it".
grant select on public.health_problems to authenticated, service_role;
grant update (taken_at, taken_by) on public.health_problems to service_role;
grant select on public.health_watch to service_role;

drop policy if exists "org_admins read their problems" on public.health_problems;
create policy "org_admins read their problems" on public.health_problems for select to authenticated
  using (private.is_org_admin(organization_id));

do $$
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'printio_watch') then
    create role printio_watch nologin;
  end if;
end
$$;

create schema if not exists watch;
revoke all on schema watch from public, anon, authenticated, service_role;
grant usage on schema watch to printio_watch;

-- Everything one look needs, for schools that are not paused and have Look only on. failed carries the recorded error
-- text because the Worker turns it into one of a fixed list of kinds (apps/web/lib/job-failure.ts) and then drops it:
-- it is never stored, mailed, logged or sent to Jev.
create or replace function watch.snapshot(p_now timestamptz default now())
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', o.id, 'name', o.name, 'timezone', coalesce(s.timezone, 'UTC'),
    'servers', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'status', a.status, 'paused', a.paused, 'version', a.version, 'last_seen_at', a.last_seen_at,
        'web_state', a.web_update_status ->> 'state', 'web_at', a.web_update_status ->> 'at'))
      from public.agents a where a.organization_id = o.id), '[]'::jsonb),
    'printers', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'status', p.status, 'status_code', p.status_code, 'last_status_at', p.last_status_at))
      from public.printers p where p.organization_id = o.id), '[]'::jsonb),
    'failed', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('at', f.updated_at, 'error', f.error)) from (
        select j.updated_at, pg_catalog.left(j.error_message, 500) as error from public.print_jobs j
        where j.organization_id = o.id and not j.is_test_print and j.status = 'failed'
          and j.updated_at between p_now - interval '3 hours' and p_now
        order by j.updated_at desc limit 200) f), '[]'::jsonb),
    'printed', (select count(*) from public.print_jobs j
      where j.organization_id = o.id and not j.is_test_print and j.status = 'completed'
        and j.updated_at between p_now - interval '3 hours' and p_now),
    'stuck', (select count(*) from public.print_jobs j
      where j.organization_id = o.id and not j.is_test_print
        and j.status in ('approved', 'claimed', 'downloading', 'downloaded', 'printing')
        and j.updated_at < p_now - interval '30 minutes'),
    'open', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', h.id, 'kind', h.kind, 'audience', h.audience, 'decided_by', h.decided_by, 'developer_chance', h.developer_chance,
        'facts', h.facts, 'opened_at', h.opened_at, 'last_seen_at', h.last_seen_at, 'told_at', h.told_at))
      from public.health_problems h where h.organization_id = o.id and h.solved_at is null), '[]'::jsonb)
  )), '[]'::jsonb)
  from public.organizations o
  left join public.organization_settings s on s.organization_id = o.id
  where not exists (select 1 from public.school_pauses z where z.organization_id = o.id)
    and not exists (select 1 from public.support_settings t where t.organization_id = o.id and not t.look_enabled)
$$;

-- Opens a problem, or refreshes the open one of the same kind. A problem already given to the team stays with the team.
create or replace function watch.report(
  p_school uuid, p_kind text, p_audience text, p_decided_by text, p_chance numeric, p_facts jsonb)
returns uuid language sql volatile security definer set search_path = '' as $$
  insert into public.health_problems as h (organization_id, kind, audience, decided_by, developer_chance, facts)
  values (p_school, p_kind, p_audience, p_decided_by, p_chance, coalesce(p_facts, '{}'::jsonb))
  on conflict (organization_id, kind) where solved_at is null do update
    set last_seen_at = now(), facts = excluded.facts,
        audience = case when h.audience = 'team' then 'team' else excluded.audience end,
        decided_by = case when h.audience = 'team' then h.decided_by else excluded.decided_by end,
        developer_chance = case when h.audience = 'team' then h.developer_chance else excluded.developer_chance end
  returning h.id
$$;

create or replace function watch.solve(p_id uuid)
returns void language sql volatile security definer set search_path = '' as $$
  update public.health_problems set solved_at = now() where id = p_id and solved_at is null
$$;

-- Mail still owed, newest first: problems for the team not told yet, and solved ones whose "Solved" was not sent.
create or replace function watch.mail_due()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', d.id, 'school_id', d.organization_id, 'school', d.name, 'timezone', d.timezone, 'kind', d.kind, 'decided_by', d.decided_by,
      'developer_chance', d.developer_chance, 'facts', d.facts, 'opened_at', d.opened_at, 'solved_at', d.solved_at)
    order by d.opened_at desc), '[]'::jsonb)
  from (
    select h.*, o.name, coalesce(s.timezone, 'UTC') as timezone
    from public.health_problems h
    join public.organizations o on o.id = h.organization_id
    left join public.organization_settings s on s.organization_id = o.id
    where h.audience = 'team'
      and not exists (select 1 from public.school_pauses z where z.organization_id = h.organization_id)
      and not exists (select 1 from public.support_settings t where t.organization_id = h.organization_id and not t.look_enabled)
      and ((h.told_at is null and h.solved_at is null) or (h.told_at is not null and h.solved_at is not null and h.solved_told_at is null))
    order by h.opened_at desc limit 50) d
$$;

create or replace function watch.mailed(p_id uuid, p_solved boolean)
returns void language sql volatile security definer set search_path = '' as $$
  update public.health_problems
  set told_at = case when p_solved then told_at else coalesce(told_at, now()) end,
      solved_told_at = case when p_solved then now() else solved_told_at end
  where id = p_id
$$;

-- One Jev call, counted BEFORE it is made. False when today's limit is used up.
create or replace function watch.jev_take(p_limit int)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
begin
  update public.health_watch
  set jev_calls = case when jev_day = current_date then jev_calls else 0 end + 1,
      jev_tokens = case when jev_day = current_date then jev_tokens else 0 end,
      jev_failed = case when jev_day = current_date then jev_failed else 0 end,
      jev_day = current_date
  where id and (jev_day is distinct from current_date or jev_calls < p_limit) and p_limit > 0;
  return found;
end;
$$;

create or replace function watch.jev_done(p_tokens int, p_ok boolean)
returns void language sql volatile security definer set search_path = '' as $$
  update public.health_watch
  set jev_tokens = jev_tokens + greatest(coalesce(p_tokens, 0), 0), jev_failed = jev_failed + case when p_ok then 0 else 1 end
  where id
$$;

-- End of a look. Solved problems are kept for 90 days. A school that was paused or turned Look only off is no longer
-- looked at, so what was open there is closed without a "Solved" mail.
create or replace function watch.finish()
returns void language sql volatile security definer set search_path = '' as $$
  update public.health_problems h set solved_at = now(), solved_told_at = now()
  where h.solved_at is null
    and (exists (select 1 from public.school_pauses z where z.organization_id = h.organization_id)
      or exists (select 1 from public.support_settings t where t.organization_id = h.organization_id and not t.look_enabled));
  delete from public.health_problems where solved_at < now() - interval '90 days';
  update public.health_watch set last_run_at = now() where id;
$$;

revoke all on all functions in schema watch from public, anon, authenticated, service_role;
grant execute on all functions in schema watch to printio_watch;

comment on table public.health_problems is 'Early warnings. Written only by the watcher (schema watch); a school''s admin reads their own.';
