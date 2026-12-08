-- Printio: per-printer access ("restricted" printers such as the Shluchim office colour printer, paid by that office).
-- Additive and re-runnable. Nothing existing changes for an UNRESTRICTED printer (the default for every row).
--
--   printers.restricted   false (default): every member of the school may use the printer, exactly as before.
--                         true: only the members listed in printer_access may print to it. Org admins still SEE it (to
--                         manage it) but are not allowed to print to it unless they are listed too.
--   printer_access        one row per (printer, member). role 'member' = may print; role 'manager' = may print AND add or
--                         remove members ('member' rows only) of THAT printer, with no other admin rights. Managers are
--                         chosen by an org admin.
--
-- Enforcement layers: (1) RLS below hides a restricted printer (and through the printers join, its profiles) from members
-- who may not use it; (2) the job pipeline (apps/web/lib/jobs/create-print-job.ts, website and print dialog) checks
-- printer_access again with the service role before any work and refuses the job. Never trust the client.
--
-- Room for later (NOT built): one-time print passes a manager can send ("N jobs, expires"). They fit as a separate table
-- printer_access_passes (printer_id, organization_id, code_hash, jobs_left, expires_at, created_by) checked in the same
-- place as printer_access; nothing here needs to change for it.
--
-- Grants (CLAUDE.md, Supabase Data API change): explicit, never anon; RLS stays the row-access layer.
-- Settings for the advanced print options (paper type, trays, scaling, colour) need no column: they live in
-- print_jobs.finishing (jsonb), like paperType / duplexEdge before them.

alter table public.printers add column if not exists restricted boolean not null default false;

create table if not exists public.printer_access (
  printer_id uuid not null references public.printers (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null default 'member' check (role in ('member', 'manager')),
  added_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (printer_id, user_id)
);
create index if not exists printer_access_user_idx on public.printer_access (user_id);
create index if not exists printer_access_org_idx on public.printer_access (organization_id);
create index if not exists printer_access_added_by_idx on public.printer_access (added_by);

-- Helpers (security definer: policies on printer_access must not query printer_access through its own RLS).
create or replace function private.printer_org(target_printer uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select organization_id from public.printers where id = target_printer
$$;

create or replace function private.has_printer_access(target_printer uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.printer_access a
    join public.organization_members m on m.user_id = a.user_id and m.organization_id = a.organization_id and m.status = 'active'
    where a.printer_id = target_printer
      and a.user_id = auth.uid()
  )
$$;

create or replace function private.is_printer_manager(target_printer uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.printer_access a
    join public.organization_members m on m.user_id = a.user_id and m.organization_id = a.organization_id and m.status = 'active'
    where a.printer_id = target_printer
      and a.user_id = auth.uid()
      and a.role = 'manager'
  )
$$;

create or replace function private.is_active_member(target_org uuid, target_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.organization_members m
    where m.organization_id = target_org and m.user_id = target_user and m.status = 'active'
  )
$$;

revoke all on function private.printer_org(uuid) from public, anon;
revoke all on function private.has_printer_access(uuid) from public, anon;
revoke all on function private.is_printer_manager(uuid) from public, anon;
revoke all on function private.is_active_member(uuid, uuid) from public, anon;
grant execute on function private.printer_org(uuid) to authenticated, service_role;
grant execute on function private.has_printer_access(uuid) to authenticated, service_role;
grant execute on function private.is_printer_manager(uuid) to authenticated, service_role;
grant execute on function private.is_active_member(uuid, uuid) to authenticated, service_role;

-- printers: a restricted printer is visible only to its listed members (and managers) and to org admins.
drop policy if exists "members can view their org's printers" on public.printers;
create policy "members can view their org's printers"
  on public.printers for select
  to authenticated
  using (
    organization_id in (select private.user_org_ids())
    and (not restricted or private.is_org_admin(organization_id) or private.has_printer_access(id))
  );

-- printer_access
alter table public.printer_access enable row level security;

drop policy if exists "members see their own printer access" on public.printer_access;
create policy "members see their own printer access"
  on public.printer_access for select
  to authenticated
  using (user_id = (select auth.uid()) or private.is_org_admin(organization_id) or private.is_printer_manager(printer_id));

-- Admins add anyone (member or manager); a printer's manager adds plain members to that printer only. The member must
-- be an active member of the printer's own school.
drop policy if exists "admins and printer managers add printer access" on public.printer_access;
create policy "admins and printer managers add printer access"
  on public.printer_access for insert
  to authenticated
  with check (
    organization_id = private.printer_org(printer_id)
    and private.is_active_member(organization_id, user_id)
    and (private.is_org_admin(organization_id) or (private.is_printer_manager(printer_id) and role = 'member'))
  );

drop policy if exists "admins change printer access" on public.printer_access;
create policy "admins change printer access"
  on public.printer_access for update
  to authenticated
  using (private.is_org_admin(organization_id))
  with check (private.is_org_admin(organization_id) and organization_id = private.printer_org(printer_id));

drop policy if exists "admins and printer managers remove printer access" on public.printer_access;
create policy "admins and printer managers remove printer access"
  on public.printer_access for delete
  to authenticated
  using (private.is_org_admin(organization_id) or (private.is_printer_manager(printer_id) and role = 'member'));

revoke all on public.printer_access from anon;
grant select, insert, update, delete on public.printer_access to authenticated, service_role;
