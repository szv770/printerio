-- Printio: paper-tray levels and supplies (toner, staples) read by the print agent over SNMP, and admin names for trays.
-- Additive and re-runnable: three new columns on printers, no new table (so no new grants), RLS unchanged.
--
-- printers.supplies: the agent's latest SuppliesSnapshot (packages/shared/src/printer-supplies.ts), narrowed by the website
-- before it is stored (app/api/agents/heartbeat -> lib/printers/probe-report.ts). Null = never reported. DISPLAY ONLY:
-- it never decides who may print or what happens to a job.
-- printers.supplies_at: when that snapshot arrived (the website ignores one older than about 15 minutes).
-- printers.tray_labels: the admin's own names for the trays, keyed by the tray's Printer MIB row index ("1".."99"),
-- e.g. {"1": "Booklet paper (Letter, long edge)"}. Written by app/admin/printers (org admins only).
--
-- Access: members already SELECT printers under "members can view their org's printers" (0058), so the home page can show
-- the status pill. Only "org_admins can update printers" (0006) allows UPDATE for signed-in users; the agent writes
-- supplies with the service role. Nothing here widens that.

alter table public.printers
  add column if not exists supplies jsonb,
  add column if not exists supplies_at timestamptz,
  add column if not exists tray_labels jsonb not null default '{}';

do $$ begin
  alter table public.printers add constraint printers_supplies_shape_check
    check (supplies is null or (jsonb_typeof(supplies) = 'object'
      and jsonb_typeof(coalesce(supplies -> 'trays', '[]')) = 'array'
      and jsonb_typeof(coalesce(supplies -> 'supplies', '[]')) = 'array'
      and pg_column_size(supplies) < 16384));
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.printers add constraint printers_tray_labels_shape_check
    check (jsonb_typeof(tray_labels) = 'object' and pg_column_size(tray_labels) < 16384);
exception when duplicate_object then null; end $$;

comment on column public.printers.supplies is 'Latest paper-tray and supply (toner, staples) snapshot read by the print agent over SNMP (standard Printer MIB). Null = never reported. Display only.';
comment on column public.printers.supplies_at is 'When printers.supplies was last reported by the print agent.';
comment on column public.printers.tray_labels is 'Admin names for paper trays, keyed by the tray''s Printer MIB row index ("1".."99"). Display only.';
comment on column public.printers.snmp_config is 'Reserved for model-specific SNMP overrides. The print agent already reads the standard Printer MIB trays and supplies with community "public" regardless of this value; printing is unaffected either way.';
