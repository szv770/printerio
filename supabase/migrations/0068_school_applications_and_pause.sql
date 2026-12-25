-- 0068_school_applications_and_pause.sql
-- "Apply for your school", the switch that opens it, and pausing a school (docs/PLAN-MANY-SCHOOLS.md sec 2, D2b).
-- Everything here is read and written by the server only (service_role): RLS is on with no policies, and members and
-- visitors get no grant. Additive and re-runnable.

-- What somebody wrote on /apply. It creates nothing by itself.
create table if not exists public.school_applications (
  id uuid primary key default gen_random_uuid(),
  school_name text not null check (char_length(school_name) between 1 and 120),
  contact_name text not null check (char_length(contact_name) between 1 and 100),
  email text not null check (char_length(email) between 3 and 254),
  phone text check (char_length(phone) <= 30),
  people_estimate int not null check (people_estimate between 1 and 100000),
  printers_estimate int not null check (printers_estimate between 1 and 1000),
  note text check (char_length(note) <= 1000),
  status text not null default 'new' check (status in ('new', 'approved', 'declined')),
  -- A private note for the Printio team. The person who applied never sees it.
  team_note text check (char_length(team_note) <= 2000),
  created_at timestamptz not null default now(),
  answered_at timestamptz,
  answered_by uuid references public.profiles(id) on delete set null,
  -- The school made from this application, and the first admin's invite. One application makes at most one school.
  organization_id uuid references public.organizations(id) on delete set null,
  invitation_id uuid references public.organization_invitations(id) on delete set null
);

create index if not exists school_applications_new_idx on public.school_applications (status, created_at desc);
create unique index if not exists school_applications_org_idx on public.school_applications (organization_id) where organization_id is not null;
create index if not exists school_applications_answered_by_idx on public.school_applications (answered_by) where answered_by is not null;
create index if not exists school_applications_invitation_idx on public.school_applications (invitation_id) where invitation_id is not null;

-- One row for the whole installation. Applications are OFF until the Owner turns them on.
create table if not exists public.platform_settings (
  id boolean primary key default true check (id),
  taking_applications boolean not null default false,
  changed_at timestamptz,
  changed_by uuid references public.profiles(id) on delete set null
);
insert into public.platform_settings (id) values (true) on conflict (id) do nothing;

-- A row means the school is paused: no new prints. A table of its own, because a school's admin may update their
-- organizations row and must not be able to lift their own pause.
create table if not exists public.school_pauses (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  paused_at timestamptz not null default now(),
  paused_by uuid references public.profiles(id) on delete set null
);
create index if not exists school_pauses_paused_by_idx on public.school_pauses (paused_by) where paused_by is not null;

alter table public.school_applications enable row level security;
alter table public.platform_settings enable row level security;
alter table public.school_pauses enable row level security;

revoke all on public.school_applications, public.platform_settings, public.school_pauses from anon, authenticated;
grant select, insert, update, delete on public.school_applications to service_role;
grant select, insert, update, delete on public.platform_settings to service_role;
grant select, insert, update, delete on public.school_pauses to service_role;

comment on table public.school_applications is 'Applications from /apply. Server only; the Owner and Secretary read them on /platform.';
comment on table public.school_pauses is 'Paused schools. A missing row (or missing table) means not paused.';

-- Makes the school for one application in ONE transaction: the school, its settings, the first admin's invite, the
-- application marked approved, and the record of it. Two clicks, or two people at once, make one school: the second
-- call waits for the first (row lock) and is handed the school that already exists. Any failure undoes all of it.
create or replace function public.create_school_from_application(
  p_application_id uuid,
  p_name text,
  p_slug text,
  p_domains text[],
  p_timezone text,
  p_admin_email text,
  p_code text,
  p_expires_at timestamptz,
  p_actor uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_app public.school_applications%rowtype;
  v_org uuid;
  v_invitation uuid;
begin
  select * into v_app from public.school_applications where id = p_application_id for update;
  if not found then
    return jsonb_build_object('state', 'not_found');
  end if;
  if v_app.organization_id is not null then
    return jsonb_build_object('state', 'exists', 'organization_id', v_app.organization_id);
  end if;
  if v_app.status <> 'new' then
    -- 'declined', or 'approved' with its school since removed.
    return jsonb_build_object('state', case when v_app.status = 'declined' then 'declined' else 'gone' end);
  end if;

  insert into public.organizations (name, slug, allowed_domains)
  values (p_name, p_slug, p_domains)
  returning id into v_org;

  insert into public.organization_settings (organization_id, timezone) values (v_org, p_timezone);

  insert into public.organization_invitations (organization_id, code, email, role, max_uses, expires_at, created_by)
  values (v_org, p_code, p_admin_email, 'org_admin', 1, p_expires_at, p_actor)
  returning id into v_invitation;

  update public.school_applications
  set status = 'approved', answered_at = now(), answered_by = p_actor, organization_id = v_org, invitation_id = v_invitation
  where id = p_application_id;

  insert into public.audit_logs (organization_id, actor_id, action, target_type, target_id, metadata)
  values
    (v_org, p_actor, 'platform.organization_created', 'organization', v_org,
      jsonb_build_object('name', p_name, 'slug', p_slug, 'allowed_domains', p_domains)),
    (v_org, p_actor, 'platform.application_approved', 'school_application', p_application_id, '{}'::jsonb);

  return jsonb_build_object('state', 'created', 'organization_id', v_org);
end;
$$;

revoke all on function public.create_school_from_application(uuid, text, text, text[], text, text, text, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.create_school_from_application(uuid, text, text, text[], text, text, text, timestamptz, uuid) to service_role;
