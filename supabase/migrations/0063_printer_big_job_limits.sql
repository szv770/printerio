-- Per-printer big-job limits (owner, 2026-12-17): a printer's managers or an org admin may set their own limits for
-- one printer (e.g. a paid colour printer). The LOWER of the printer's and the organization's limit asks first
-- (lib/jobs/big-job.ts). Null = only the organization's limit. Written with the service role after the rights check
-- in the printer's Access page; members still cannot update printers. No new table: printers keeps its grants and RLS.
alter table printers
  add column if not exists big_job_bw_sheets integer
    check (big_job_bw_sheets is null or big_job_bw_sheets between 1 and 100000),
  add column if not exists big_job_color_sheets integer
    check (big_job_color_sheets is null or big_job_color_sheets between 1 and 100000);

comment on column printers.big_job_bw_sheets is
  'Optional black-and-white big-job limit for this printer (sheets). The lower of this and the organization''s limit asks first.';
comment on column printers.big_job_color_sheets is
  'Optional colour big-job limit for this printer (sheets). The lower of this and the organization''s limit asks first.';
