/**
 * The big-job question (owner, docs/NOW.md 2026-12-08 answers; replaces the old hard 300-sheet block, 2026-12-17).
 * A job over the organization's limit (physical sheets: pages x copies, halved when double-sided) is never refused:
 * the website asks "Print anyway?" first, and a print-dialog (IPP) job, whose sender is not on the site, is held.
 * Everyone gets it, admins included. Limits live in organization_settings (migration 0061), set in Admin > Settings.
 */
export const DEFAULT_BIG_JOB_BW_SHEETS = 1000;
export const DEFAULT_BIG_JOB_COLOR_SHEETS = 150;
export const BIG_JOB_SHEETS_MAX = 100000;

export function bigJobLimit(
  settings: { big_job_bw_sheets?: number | null; big_job_color_sheets?: number | null } | null | undefined,
  colorMode: "bw" | "color",
): number {
  const v = colorMode === "color" ? settings?.big_job_color_sheets : settings?.big_job_bw_sheets;
  if (typeof v === "number" && Number.isInteger(v) && v >= 1) return v;
  return colorMode === "color" ? DEFAULT_BIG_JOB_COLOR_SHEETS : DEFAULT_BIG_JOB_BW_SHEETS;
}

export function bigJobHeldReason(sheets: number, limit: number): string {
  return `This is a big job: about ${sheets} sheets of paper (more than ${limit}), so nothing was printed yet. To print it, send it from the Printio website, where you can confirm it.`;
}
