import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

/** Jobs the print server has picked up and is sending: always ahead of a job still waiting. */
export const IN_FLIGHT_STATES = ["claimed", "downloading", "downloaded", "printing"] as const;

/**
 * "Waiting for the printer - 2 jobs ahead of yours" (design plan, honest progress steps). Only a count leaves the
 * server: nothing about whose jobs they are. Jobs are sent oldest first (see api/agents/jobs/claimable), so "ahead"
 * means: on the same printer, being sent now, or approved and sent before this one.
 */
export async function countJobsAhead(
  service: SupabaseClient<Database>,
  job: { id: string; organization_id: string; printer_id: string | null; status: string; created_at: string },
): Promise<number | null> {
  if (job.status !== "approved" || !job.printer_id) return null;
  const base = () =>
    service
      .from("print_jobs")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", job.organization_id)
      .eq("printer_id", job.printer_id as string)
      .neq("id", job.id);
  const [inFlight, older] = await Promise.all([
    base().in("status", [...IN_FLIGHT_STATES]),
    base().eq("status", "approved").lt("created_at", job.created_at),
  ]);
  if (inFlight.error || older.error) return null;
  return (inFlight.count ?? 0) + (older.count ?? 0);
}

/** The line under "Waiting for the printer". null when we do not know. */
export function jobsAheadText(n: number | null | undefined): string | null {
  if (n == null || n < 0) return null;
  if (n === 0) return "Yours is next";
  return n === 1 ? "1 job ahead of yours" : `${n} jobs ahead of yours`;
}
