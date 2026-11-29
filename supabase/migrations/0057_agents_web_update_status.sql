-- Printio: INTERIM (delete when the website moves to Cloudflare, phase H/J in docs/TARGET-ARCHITECTURE.md).
-- The last thing the print server's Agent read from the website rebuild's status file
-- (C:\ProgramData\Printio\WebUpdate\status.json, written by tools/self-host/update-web.ps1), so an admin can see on
-- the print server page whether the background website rebuild finished, without logging in to the PC.
-- Additive and re-runnable: one nullable column on an existing table. No new grant: agents' existing table-level
-- grants already cover every column, and RLS on agents is unchanged. Only the heartbeat route (service role) writes it.

alter table public.agents add column if not exists web_update_status jsonb
  check (web_update_status is null or (jsonb_typeof(web_update_status) = 'object' and octet_length(web_update_status::text) <= 2000));

comment on column public.agents.web_update_status is
  'INTERIM (delete with the Cloudflare move): the website rebuild status this Agent last read from its own PC, '
  '{state: building|done|failed, message, at}. Self-reported by the Agent, display only. Null until reported.';
