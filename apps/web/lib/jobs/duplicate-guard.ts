import { createHash } from "node:crypto";

/**
 * The duplicate guard (owner, docs/NOW.md 2026-12-08 answers, built 2026-12-17): the same person sending a
 * byte-identical file with the SAME settings within 2 minutes. The website asks first ("Yes, print it again"); a
 * print-dialog job (its sender is not on the site to answer) is held until the end of the day. Only jobs that were
 * actually sent or are on their way count: a held, cancelled, denied, rejected, expired or failed earlier job does not
 * (so resending a job that was held or failed is never questioned).
 */
export const DUPLICATE_WINDOW_MS = 2 * 60 * 1000;
export const DUPLICATE_COUNTED_STATUSES = [
  "pending_approval",
  "approved",
  "claimed",
  "downloading",
  "downloaded",
  "printing",
  "submitted_to_spooler",
  "completed",
] as const;

/** sha256 over the original file's bytes and every print choice (stable key order), stored as print_jobs.finishing.duplicateKey (no migration). */
export function duplicateKey(originalBytes: Uint8Array, settings: Record<string, unknown>): string {
  const h = createHash("sha256");
  h.update(originalBytes);
  h.update("\u0000");
  h.update(JSON.stringify(Object.keys(settings).sort().map((k) => [k, settings[k] ?? null])));
  return h.digest("hex");
}

export function minutesAgo(createdAt: string, now: Date): number {
  return Math.max(0, Math.round((now.getTime() - Date.parse(createdAt)) / 60000));
}

export function duplicateHeldReason(jobNumber: string): string {
  return `You sent this same file with the same settings a moment ago (${jobNumber}), so this copy was not printed. To print it again, send it from the Printio website. It is removed at the end of the day.`;
}
