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

/**
 * The limit for a job on one printer: the LOWER of the organization's limit and the printer's own (owner, 2026-12-17;
 * migration 0063, set by the printer's managers or an admin). A printer with no limit of its own uses the organization's.
 */
export function bigJobLimitFor(
  orgSettings: { big_job_bw_sheets?: number | null; big_job_color_sheets?: number | null } | null | undefined,
  printer: { big_job_bw_sheets?: number | null; big_job_color_sheets?: number | null } | null | undefined,
  colorMode: "bw" | "color",
): number {
  const org = bigJobLimit(orgSettings, colorMode);
  const own = colorMode === "color" ? printer?.big_job_color_sheets : printer?.big_job_bw_sheets;
  return typeof own === "number" && Number.isInteger(own) && own >= 1 ? Math.min(org, own) : org;
}

export function bigJobHeldReason(sheets: number, limit: number): string {
  return `This is a big job: about ${sheets} sheets of paper (more than ${limit}), so nothing was printed yet. To print it, send it from the Printio website, where you can confirm it. It is removed at the end of the day.`;
}

export const DEFAULT_TIMEZONE = "America/New_York";

/** A valid IANA time zone name (as the server's Intl knows it). */
export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || tz.length === 0 || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** The organization's time zone (organization_settings.timezone, migration 0062), else America/New_York. */
export function orgTimeZone(settings: { timezone?: string | null } | null | undefined): string {
  return isValidTimeZone(settings?.timezone) ? settings.timezone : DEFAULT_TIMEZONE;
}

/** Milliseconds the wall clock in `tz` is ahead of UTC at instant `ms`. */
function tzOffsetMs(ms: number, tz: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(ms));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const wall = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return wall - Math.floor(ms / 1000) * 1000;
}

/**
 * The next local midnight in `tz` after `now`: when a held big print-dialog job stops waiting (owner: "cancelled at end
 * of day"). The daily sweep then marks it expired, the same as every held job past its expiry.
 */
export function endOfLocalDay(now: Date, tz: string): Date {
  const offset = tzOffsetMs(now.getTime(), tz);
  const local = new Date(now.getTime() + offset);
  const nextMidnightWall = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + 1);
  // First guess with today's offset, then correct once for a daylight-saving change before midnight.
  let guess = nextMidnightWall - offset;
  guess = nextMidnightWall - tzOffsetMs(guess, tz);
  return new Date(guess);
}
