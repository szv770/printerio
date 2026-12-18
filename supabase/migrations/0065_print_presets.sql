-- Printio: saved print presets ("30 copies, two-sided", "Booklet, 11x17"). Each person saves their own (owner, 2026-12-18);
-- nobody else sees them, admins included. Additive and re-runnable: one new table, nothing existing is touched.
--
-- settings holds the Print page's choices (the same shape "Print again" uses, minus the page range). The website checks
-- the shape before saving and again when applying, so an odd row can never set an option the printer does not have.

create table if not exists public.print_presets (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 40),
  settings jsonb not null check (jsonb_typeof(settings) = 'object' and pg_column_size(settings) <= 2048),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists print_presets_user_idx on public.print_presets (user_id, organization_id, created_at);

drop trigger if exists print_presets_set_updated_at on public.print_presets;
create trigger print_presets_set_updated_at
  before update on public.print_presets
  for each row execute function private.set_updated_at();

alter table public.print_presets enable row level security;

-- Your own presets, in an organization you belong to. Nothing more.
drop policy if exists print_presets_own on public.print_presets;
create policy print_presets_own on public.print_presets
  for all to authenticated
  using (user_id = (select auth.uid()) and organization_id in (select private.user_org_ids()))
  with check (user_id = (select auth.uid()) and organization_id in (select private.user_org_ids()));

revoke all on public.print_presets from anon;
grant select, insert, update, delete on public.print_presets to authenticated, service_role;
