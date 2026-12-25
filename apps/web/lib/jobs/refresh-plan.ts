import type { JobProgress } from "@/lib/job-progress";

/** Whether the job page still needs its timer. Every final state answers no. */
export function jobStillMoving(status: string, progress: Pick<JobProgress, "halted" | "retryable">): boolean {
  if (progress.retryable) return true;
  return !progress.halted && status !== "completed";
}

/**
 * A completed job's page can still change for a moment: the JOB_COMPLETED event (with the printer's confirmation) is
 * written just after the job row, and the printer may report trouble as it starts printing (not pushed by Realtime).
 */
const TAIL_MS = [3_000, 10_000, 25_000, 60_000] as const;
const RECENT_MS = 2 * 60_000;

export function completionTail(status: string, completedAt: string, nowMs: number, watched: boolean): readonly number[] {
  if (status !== "completed") return [];
  return watched || nowMs - Date.parse(completedAt) < RECENT_MS ? TAIL_MS : [];
}
