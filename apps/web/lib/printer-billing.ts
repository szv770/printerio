/**
 * Per-printer billing view (e.g. the Shluchim office printer): pages per member per month, split colour / B&W, with
 * the estimated cost. Pure so it is unit-testable; the page is app/admin/reports/printer-billing.
 */

/** One job on one printer. */
export interface BillingJobRow {
  createdBy: string;
  colorMode: string;
  status: string;
  estimatedPrintedSides: number;
  estimatedCostCents: number | null;
  createdAt: string;
}

export interface BillingRow {
  userId: string;
  label: string;
  jobs: number;
  colorSides: number;
  bwSides: number;
  /** Sum of the jobs' estimated_cost_cents (set from the printer's prices when the job was made); null = no price known. */
  costCents: number | null;
}

/** Jobs that reached the printer. Held, rejected, cancelled and failed jobs are not billed. */
export const BILLED_STATUSES: ReadonlySet<string> = new Set(["printing", "submitted_to_spooler", "completed"]);

/** "YYYY-MM" for a date (UTC). */
export function periodOf(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Accepts "YYYY-MM" only; anything else falls back to `fallback`. */
export function parsePeriod(raw: string | string[] | undefined, fallback: string): string {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return v && /^\d{4}-(0[1-9]|1[0-2])$/.test(v) ? v : fallback;
}

/** [start, end) ISO timestamps for a "YYYY-MM" period (UTC). */
export function periodBounds(period: string): { start: string; end: string } {
  const [y, m] = period.split("-").map(Number) as [number, number];
  return { start: new Date(Date.UTC(y, m - 1, 1)).toISOString(), end: new Date(Date.UTC(y, m, 1)).toISOString() };
}

/**
 * Pages per member for one printer and one month ("YYYY-MM", UTC). Estimates only: printed sides come from the
 * job's own estimate, not from the printer's counter. Most sides first.
 */
export function aggregatePrinterBilling(
  jobs: BillingJobRow[],
  period: string,
  labelFor: (userId: string) => string,
): BillingRow[] {
  const byUser = new Map<string, BillingRow>();
  for (const j of jobs) {
    if (!BILLED_STATUSES.has(j.status) || !j.createdAt.startsWith(period)) continue;
    const row = byUser.get(j.createdBy) ?? {
      userId: j.createdBy,
      label: labelFor(j.createdBy),
      jobs: 0,
      colorSides: 0,
      bwSides: 0,
      costCents: null,
    };
    row.jobs += 1;
    if (j.colorMode === "color") row.colorSides += j.estimatedPrintedSides;
    else row.bwSides += j.estimatedPrintedSides;
    if (j.estimatedCostCents !== null) row.costCents = (row.costCents ?? 0) + j.estimatedCostCents;
    byUser.set(j.createdBy, row);
  }
  return [...byUser.values()].sort(
    (a, b) => b.colorSides + b.bwSides - (a.colorSides + a.bwSides) || a.label.localeCompare(b.label),
  );
}
