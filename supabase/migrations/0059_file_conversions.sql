-- Printio: Word / Excel / PowerPoint files converted to PDF by the school's own print server (docs/PLAN-2026-12-08.md section 3).
-- Additive and re-runnable: one new table, nothing existing is touched.
--
-- The website runs as SYSTEM on the print server, so it never opens an untrusted Office file itself. It stores the member's
-- upload (Storage, gateway-intake/<user>/...), adds a row here, and the print AGENT of the same school (the limited
-- printio-svc account, firewalled from the LAN) claims it, converts it with LibreOffice and sends the PDF back. The browser
-- asks the website how the row is doing and then continues as with a picked PDF.
--
-- Service role only: members never read or write this table (the website's own server actions answer for them, after checking
-- that the row is theirs). Nothing is granted to anon or authenticated; RLS is on with no policy as a second wall.

create table if not exists public.file_conversions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  requested_by uuid not null references public.profiles (id) on delete cascade,
  -- The office extension, from a fixed list; LibreOffice picks its import filter from it. Never the member's file name.
  ext text not null check (ext in ('docx', 'doc', 'xlsx', 'xls', 'pptx', 'ppt', 'odt', 'ods', 'odp', 'rtf')),
  source_path text not null check (char_length(source_path) between 1 and 300),
  source_bytes bigint not null check (source_bytes > 0),
  status text not null default 'queued' check (status in ('queued', 'claimed', 'done', 'failed')),
  claimed_by uuid references public.agents (id) on delete set null,
  lease_until timestamptz,
  result_path text check (result_path is null or char_length(result_path) <= 300),
  error_code text check (error_code is null or error_code in ('not_installed', 'timeout', 'failed', 'not_office', 'expired', 'too_large')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists file_conversions_claim_idx on public.file_conversions (organization_id, status, created_at);
create index if not exists file_conversions_requested_by_idx on public.file_conversions (requested_by, created_at);
-- Each upload is converted once, and a member has at most one conversion waiting or running: nobody can fill the print
-- server's queue (the website says "busy" on the unique violation; it gives up the member's stale rows first).
create unique index if not exists file_conversions_source_path_key on public.file_conversions (source_path);
create unique index if not exists file_conversions_one_active_per_member
  on public.file_conversions (requested_by) where status in ('queued', 'claimed');

drop trigger if exists file_conversions_set_updated_at on public.file_conversions;
create trigger file_conversions_set_updated_at
  before update on public.file_conversions
  for each row execute function private.set_updated_at();

alter table public.file_conversions enable row level security; -- no policy on purpose: service role only

revoke all on public.file_conversions from authenticated;
revoke all on public.file_conversions from anon;
grant select, insert, update, delete on public.file_conversions to service_role;
