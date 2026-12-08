-- Printio: who may print to a printer (docs/PLAN-2026-12-08.md, "Shluchim printer access" + round 5).
-- Additive and re-runnable. Until a printer is switched to 'restricted' nothing changes for anyone.
--
--   printers.access_mode     'everyone' (default, today's behaviour) | 'restricted': only org admins and the people on
--                            printer_members (members and managers) may print to it.
--   printers.visible_to_all  restricted printers only. false (default): everyone else does not even see it.
--                            true: everyone in the organization sees it (greyed out, "ask a printer manager") but cannot print.
--   printer_members          the allowed list. is_manager = may edit this printer's list (nothing else, no other admin rights).
--
-- Writes to printer_members go through server actions with the service role after the app checks "org admin, or a manager
-- of this printer" (lib/printers/access.ts); signed-in members get read access only (their own row, or the whole list of a
-- printer they manage / when they are an org admin). Nothing for anon. Printing is enforced server-side in createPrintJob.

alter table public.printers
  add column if not exists access_mode text not null default 'everyone',
  add column if not exists visible_to_all boolean not null default false;

do $$ begin
  alter table public.printers add constraint printers_access_mode_check check (access_mode in ('everyone', 'restricted'));
exception when duplicate_object then null; end $$;

create table if not exists public.printer_members (
  printer_id uuid not null references public.printers (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  is_manager boolean not null default false,
  added_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (printer_id, user_id)
);

create index if not exists printer_members_user_idx on public.printer_members (user_id);
create index if not exists printer_members_org_idx on public.printer_members (organization_id);

alter table public.printer_members enable row level security;

-- Is the calling user a manager of this printer? (security definer: avoids a policy that queries its own table.)
create or replace function private.is_printer_manager(target_printer uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.printer_members pm
    join public.organization_members m on m.organization_id = pm.organization_id and m.user_id = pm.user_id and m.status = 'active'
    where pm.printer_id = target_printer and pm.user_id = auth.uid() and pm.is_manager
  )
$$;

-- Is the calling user on this printer's list (member or manager)?
create or replace function private.is_on_printer_list(target_printer uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.printer_members pm where pm.printer_id = target_printer and pm.user_id = auth.uid())
$$;


drop policy if exists "members read printer lists they may see" on public.printer_members;
create policy "members read printer lists they may see"
  on public.printer_members for select
  to authenticated
  using (
    organization_id in (select private.user_org_ids())
    and (user_id = (select auth.uid()) or private.is_org_admin(organization_id) or private.is_printer_manager(printer_id))
  );

grant select, insert, update, delete on public.printer_members to authenticated, service_role;
-- Signed-in members only read; every change goes through the service role after the app's check.
revoke insert, update, delete, truncate, references, trigger on public.printer_members from authenticated;
revoke all on public.printer_members from anon;

-- A restricted, not-visible printer is hidden from everyone but admins and its list (its profiles disappear with it,
-- because every member query joins printers).
drop policy if exists "members can view their org's printers" on public.printers;
create policy "members can view their org's printers"
  on public.printers for select
  to authenticated
  using (
    organization_id in (select private.user_org_ids())
    and (access_mode = 'everyone' or visible_to_all or private.is_org_admin(organization_id) or private.is_on_printer_list(id))
  );
