import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { logger } from "@/lib/logger";

/**
 * A paused school (migration 0068) takes no new prints; jobs already sent finish. Every path that makes a job asks
 * pauseRefusal() on the server first. `db` must be the service-role client: nobody signed in can read school_pauses.
 *
 * Before 0068 the table is not there, and that means NOT paused: printing must not stop because of a missing update.
 * Any other failed read means we do not know, so this one job is refused with "try again" rather than printed: a
 * paused school must not print because a read failed, and the job could not have been saved without the database
 * anyway.
 */
export type PauseState = "running" | "paused" | "unknown";

export const PAUSED_MESSAGE = "Printing is paused for your school, so this was not sent. Ask your school's administrator.";
export const PAUSE_UNKNOWN_MESSAGE = "We could not check whether printing is on for your school. Nothing was sent. Try again in a moment.";

/** Postgres "no such table", and PostgREST's version of it. */
export function isMissingTable(error: { code?: string | null } | null | undefined): boolean {
  return error?.code === "42P01" || error?.code === "PGRST205";
}

export async function schoolPauseState(db: SupabaseClient<Database>, organizationId: string): Promise<PauseState> {
  try {
    const { data, error } = await db.from("school_pauses").select("organization_id").eq("organization_id", organizationId).maybeSingle();
    if (!error) return data ? "paused" : "running";
    if (isMissingTable(error)) return "running";
    logger.error("could not read the school's pause state", { organizationId, error: error.message });
  } catch (error) {
    logger.error("could not read the school's pause state", { organizationId, error: error instanceof Error ? error.message : String(error) });
  }
  return "unknown";
}

export async function pauseRefusal(
  db: SupabaseClient<Database>,
  organizationId: string,
): Promise<{ code: "school_paused" | "pause_unknown"; message: string } | null> {
  const state = await schoolPauseState(db, organizationId);
  if (state === "running") return null;
  return state === "paused" ? { code: "school_paused", message: PAUSED_MESSAGE } : { code: "pause_unknown", message: PAUSE_UNKNOWN_MESSAGE };
}
