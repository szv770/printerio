-- Big-job question (owner, docs/NOW.md 2026-12-08 answers, built 2026-12-17). Replaces the hard 300-sheet block
-- for one job: a job over these many physical sheets (pages x copies, halved when double-sided) is not refused; the
-- website asks "Print anyway?" first, and a print-dialog job is held. Applies to everyone, admins included.
-- No new table: organization_settings keeps its existing explicit grants (0031) and RLS.
alter table organization_settings
  add column if not exists big_job_bw_sheets integer not null default 1000
    check (big_job_bw_sheets between 1 and 100000),
  add column if not exists big_job_color_sheets integer not null default 150
    check (big_job_color_sheets between 1 and 100000);

comment on column organization_settings.big_job_bw_sheets is
  'Black-and-white jobs over this many physical sheets ask "Print anyway?" first (print-dialog jobs are held). Default 1000.';
comment on column organization_settings.big_job_color_sheets is
  'Colour jobs over this many physical sheets ask "Print anyway?" first (print-dialog jobs are held). Default 150.';
