-- The organization's time zone (owner, 2026-12-08 answers): "end of the day" for held big print-dialog jobs is
-- midnight here (lib/jobs/big-job.ts endOfLocalDay). Validated by the app (Intl), set in Admin > Settings.
-- No new table: organization_settings keeps its existing explicit grants (0031) and RLS.
alter table organization_settings
  add column if not exists timezone text not null default 'America/New_York'
    check (char_length(timezone) between 1 and 64);

comment on column organization_settings.timezone is
  'IANA time zone of the organization (e.g. America/New_York). Held big print-dialog jobs expire at the next local midnight.';
