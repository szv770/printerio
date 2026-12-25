-- "Help from Printio" (docs/PLAN-MANY-SCHOOLS.md, support access; build step D2a). Only adds: the website from before
-- this migration keeps working. Re-runnable.
--
-- "Look only" (how printing is set up; no people, no documents) is ON by default for every school, old and new, with no
-- time limit, until the school's admin turns it off. "Fix printing" and "Full help" are only ever allowed for 24 hours.
--
-- Four new tables:
--   support_settings - the Look only switch. NO ROW MEANS ON. Only the school's admin can write it.
--   support_grants   - "our admin lets the Printio team in for 24 hours, at this level".
--   support_requests - the team asking to be let in. Asking gives no access.
--   support_events   - what the team looked at or changed. The school's admin reads it; nobody can change it.
--
-- The promise is kept by the database, not only by the website: the server's own role (service_role, which skips row
-- security) can NOT write the switch and can NOT insert or update a grant. Only a signed-in, active org_admin of that school can, and a trigger
-- sets the times itself, so a grant cannot be extended or raised.

create table if not exists public.support_grants (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  level text not null check (level in ('look', 'fix', 'full')),
  granted_by uuid,
  granted_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  stopped_at timestamptz,
  stopped_by uuid,
  constraint support_grants_one_day check (expires_at <= granted_at + interval '24 hours')
);
create index if not exists support_grants_org_idx on public.support_grants (organization_id, granted_at desc);

create table if not exists public.support_settings (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  look_enabled boolean not null default true,
  changed_by uuid,
  changed_at timestamptz not null default now()
);

create table if not exists public.support_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  requested_by uuid not null,
  requester_name text not null check (char_length(requester_name) between 1 and 200),
  requester_role text not null check (requester_role in ('Owner', 'Developer')),
  reason text not null check (char_length(reason) between 3 and 300),
  level text not null default 'fix' check (level in ('look', 'fix', 'full')),
  created_at timestamptz not null default now(),
  answered_at timestamptz,
  answer text check (answer in ('allowed', 'declined')),
  answered_by uuid
);
create index if not exists support_requests_org_idx on public.support_requests (organization_id, created_at desc);

create table if not exists public.support_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  grant_id uuid references public.support_grants (id) on delete cascade,
  actor_id uuid,
  actor_name text not null check (char_length(actor_name) between 1 and 200),
  kind text not null check (kind in ('allowed', 'stopped', 'declined', 'request', 'view', 'change', 'help', 'document', 'failed', 'look_on', 'look_off')),
  needs text check (needs in ('look', 'fix', 'full')),
  what text not null check (char_length(what) between 1 and 300),
  target_id uuid,
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists support_events_org_idx on public.support_events (organization_id, created_at desc);

alter table public.support_grants enable row level security;
alter table public.support_settings enable row level security;
alter table public.support_requests enable row level security;
alter table public.support_events enable row level security;

-- Explicit access (CLAUDE.md). Deliberately narrower than the usual "authenticated, service_role": see the top.
revoke all on public.support_settings, public.support_grants, public.support_requests, public.support_events from public, anon, authenticated, service_role;
grant select, insert, update on public.support_settings to authenticated;
grant select on public.support_settings to service_role;
grant select, insert, update on public.support_grants to authenticated;
grant select on public.support_grants to service_role;
grant select, update on public.support_requests to authenticated;
grant select, insert on public.support_requests to service_role;
grant select on public.support_events to authenticated;
grant select, insert on public.support_events to service_role;

drop policy if exists "org_admins read the look only switch" on public.support_settings;
create policy "org_admins read the look only switch" on public.support_settings for select to authenticated
  using (private.is_org_admin(organization_id));
drop policy if exists "org_admins set the look only switch" on public.support_settings;
create policy "org_admins set the look only switch" on public.support_settings for insert to authenticated
  with check (private.is_org_admin(organization_id));
drop policy if exists "org_admins change the look only switch" on public.support_settings;
create policy "org_admins change the look only switch" on public.support_settings for update to authenticated
  using (private.is_org_admin(organization_id)) with check (private.is_org_admin(organization_id));

drop policy if exists "org_admins read support grants" on public.support_grants;
create policy "org_admins read support grants" on public.support_grants for select to authenticated
  using (private.is_org_admin(organization_id));
drop policy if exists "org_admins allow support" on public.support_grants;
create policy "org_admins allow support" on public.support_grants for insert to authenticated
  with check (private.is_org_admin(organization_id));
drop policy if exists "org_admins stop support" on public.support_grants;
create policy "org_admins stop support" on public.support_grants for update to authenticated
  using (private.is_org_admin(organization_id)) with check (private.is_org_admin(organization_id));

drop policy if exists "org_admins read support requests" on public.support_requests;
create policy "org_admins read support requests" on public.support_requests for select to authenticated
  using (private.is_org_admin(organization_id));
drop policy if exists "org_admins answer support requests" on public.support_requests;
create policy "org_admins answer support requests" on public.support_requests for update to authenticated
  using (private.is_org_admin(organization_id)) with check (private.is_org_admin(organization_id));

drop policy if exists "org_admins read support events" on public.support_events;
create policy "org_admins read support events" on public.support_events for select to authenticated
  using (private.is_org_admin(organization_id));

create or replace function private.support_level_rank(p_level text)
returns int language sql immutable set search_path = '' as $$
  select case p_level when 'look' then 1 when 'fix' then 2 when 'full' then 3 else 0 end
$$;

create or replace function private.support_person_name(p_user uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select pg_catalog.left(coalesce(nullif(pg_catalog.btrim(display_name), ''), email), 200)
                   from public.profiles where id = p_user), 'Someone')
$$;

-- The Look only switch: who and when are set here, and each turn off or on is recorded.
create or replace function private.support_setting_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.organization_id is distinct from old.organization_id then
    raise exception 'the switch belongs to its school' using errcode = '42501';
  end if;
  new.changed_by := auth.uid();
  new.changed_at := now();
  return new;
end;
$$;

create or replace function private.support_setting_after()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  was boolean := true;
begin
  if tg_op = 'UPDATE' then
    was := old.look_enabled;
  end if;
  if was is distinct from new.look_enabled then
    insert into public.support_events (organization_id, actor_id, actor_name, kind, what)
    values (new.organization_id, new.changed_by, private.support_person_name(new.changed_by),
      case when new.look_enabled then 'look_on' else 'look_off' end,
      case when new.look_enabled then 'Turned Look only on' else 'Turned Look only off' end);
  end if;
  return null;
end;
$$;

drop trigger if exists support_setting_guard on public.support_settings;
create trigger support_setting_guard before insert or update on public.support_settings
  for each row execute function private.support_setting_guard();
drop trigger if exists support_setting_after on public.support_settings;
create trigger support_setting_after after insert or update on public.support_settings
  for each row execute function private.support_setting_after();

-- A grant: who and when are set here, never by the caller. Afterwards the only possible change is "stop".
create or replace function private.support_grant_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.granted_by := auth.uid();
    new.granted_at := now();
    new.expires_at := now() + interval '24 hours';
    new.stopped_at := null;
    new.stopped_by := null;
    return new;
  end if;
  if new is not distinct from old then
    return new;
  end if;
  if old.stopped_at is not null or new.stopped_at is null
     or (new.id, new.organization_id, new.level, new.granted_by, new.granted_at, new.expires_at)
        is distinct from (old.id, old.organization_id, old.level, old.granted_by, old.granted_at, old.expires_at) then
    raise exception 'a support grant can only be stopped' using errcode = '42501';
  end if;
  new.stopped_at := now();
  new.stopped_by := auth.uid();
  return new;
end;
$$;

-- Writes the school's own record of "allowed" and "stopped". One live grant per school: a new one ends the old one.
create or replace function private.support_grant_after()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    update public.support_grants set stopped_at = now()
      where organization_id = new.organization_id and id <> new.id and stopped_at is null and expires_at > now();
    update public.support_requests set answer = 'allowed'
      where organization_id = new.organization_id and answered_at is null;
    insert into public.support_events (organization_id, grant_id, actor_id, actor_name, kind, what)
    values (new.organization_id, new.id, new.granted_by, private.support_person_name(new.granted_by), 'allowed',
      'Allowed the Printio team in for 24 hours: ' ||
      case new.level when 'look' then 'Look only' when 'fix' then 'Fix printing' else 'Full help' end);
  elsif old.stopped_at is null and new.stopped_at is not null and old.expires_at > now() then
    insert into public.support_events (organization_id, grant_id, actor_id, actor_name, kind, what)
    values (new.organization_id, new.id, new.stopped_by, private.support_person_name(new.stopped_by), 'stopped',
      'Stopped the Printio team''s access');
  end if;
  return null;
end;
$$;

drop trigger if exists support_grant_guard on public.support_grants;
create trigger support_grant_guard before insert or update on public.support_grants
  for each row execute function private.support_grant_guard();
drop trigger if exists support_grant_after on public.support_grants;
create trigger support_grant_after after insert or update on public.support_grants
  for each row execute function private.support_grant_after();

-- A request: starts unanswered; can be answered once.
create or replace function private.support_request_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := now();
    new.answered_at := null;
    new.answer := null;
    new.answered_by := null;
    return new;
  end if;
  if new is not distinct from old then
    return new;
  end if;
  if old.answered_at is not null or new.answer is null
     or (new.id, new.organization_id, new.requested_by, new.requester_name, new.requester_role, new.reason, new.level, new.created_at)
        is distinct from (old.id, old.organization_id, old.requested_by, old.requester_name, old.requester_role, old.reason, old.level, old.created_at) then
    raise exception 'a support request can only be answered once' using errcode = '42501';
  end if;
  new.answered_at := now();
  new.answered_by := auth.uid();
  return new;
end;
$$;

create or replace function private.support_request_after()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.support_events (organization_id, actor_id, actor_name, kind, what)
    values (new.organization_id, new.requested_by, new.requester_name, 'request', 'Asked to be let in to help');
  elsif old.answered_at is null and new.answer = 'declined' then
    insert into public.support_events (organization_id, actor_id, actor_name, kind, what)
    values (new.organization_id, new.answered_by, private.support_person_name(new.answered_by), 'declined', 'Said no to the request');
  end if;
  return null;
end;
$$;

drop trigger if exists support_request_guard on public.support_requests;
create trigger support_request_guard before insert or update on public.support_requests
  for each row execute function private.support_request_guard();
drop trigger if exists support_request_after on public.support_requests;
create trigger support_request_after after insert or update on public.support_requests
  for each row execute function private.support_request_after();

-- The record. Anything the team did can only be written while a live grant of this school covers it, or (a look, with
-- no grant) while the school's Look only switch is on. So "no record, no action" also means "no access, no record".
-- No row can ever be changed or removed.
create or replace function private.support_event_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  floor_level text;
begin
  if tg_op = 'UPDATE' then
    raise exception 'the support record cannot be changed' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then
    -- Only together with the whole school (the foreign key's cascade).
    if exists (select 1 from public.organizations o where o.id = old.organization_id) then
      raise exception 'the support record cannot be removed' using errcode = '42501';
    end if;
    return old;
  end if;
  new.created_at := clock_timestamp();
  if new.kind in ('view', 'change', 'help', 'document', 'failed') then
    floor_level := case when new.kind = 'document' then 'full' when new.kind in ('change', 'help') then 'fix' else 'look' end;
    if private.support_level_rank(new.needs) < private.support_level_rank(floor_level) then
      new.needs := floor_level;
    end if;
    if new.grant_id is null and new.kind = 'view' and new.needs = 'look' and not exists (
      select 1 from public.support_settings t where t.organization_id = new.organization_id and not t.look_enabled
    ) then
      return new;
    end if;
    if not exists (
      select 1 from public.support_grants g
      where g.id = new.grant_id and g.organization_id = new.organization_id and g.stopped_at is null and g.expires_at > now()
        and private.support_level_rank(g.level) >= private.support_level_rank(new.needs)
    ) then
      raise exception 'no live support access covers this' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists support_event_guard on public.support_events;
create trigger support_event_guard before insert or update or delete on public.support_events
  for each row execute function private.support_event_guard();

-- What the team has at this school right now, judged by the database's clock: the live 24-hour grant if there is one;
-- otherwise Look only (no id, no end) unless the school turned it off. Server code only
-- (lib/platform/support-access.ts).
create or replace function public.support_live_grant(p_organization_id uuid)
returns table (id uuid, level text, expires_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  select x.id, x.level, x.expires_at
  from (
    select g.id, g.level, g.expires_at, 1 as place, g.granted_at
    from public.support_grants g
    where g.organization_id = p_organization_id and g.stopped_at is null and g.expires_at > now()
    union all
    select null::uuid, 'look'::text, null::timestamptz, 2, null::timestamptz
    from public.organizations o
    where o.id = p_organization_id
      and not exists (select 1 from public.support_settings s where s.organization_id = o.id and not s.look_enabled)
  ) x
  order by x.place, x.granted_at desc
  limit 1
$$;

revoke all on function public.support_live_grant(uuid) from public, anon, authenticated;
grant execute on function public.support_live_grant(uuid) to service_role;
revoke all on function private.support_level_rank(text), private.support_person_name(uuid), private.support_grant_guard(),
  private.support_setting_guard(), private.support_setting_after(), private.support_grant_after(), private.support_request_guard(), private.support_request_after(), private.support_event_guard()
  from public, anon, authenticated;
