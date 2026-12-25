import { schoolPauseState } from "@/lib/school-pause";
import { createServiceRoleClient } from "@/lib/supabase/service-role";

export const PAUSED_NOTICE = "Printing is paused for your school. You can still see your jobs. New prints are not taken until it is turned back on.";

/**
 * Shown to everyone at a paused school. The notice only tells them: the refusal itself is on the server, in every path
 * that makes a job. A failed read shows nothing.
 */
export async function PausedNotice({ organizationId }: { organizationId: string }) {
  let paused = false;
  try {
    paused = (await schoolPauseState(createServiceRoleClient(), organizationId)) === "paused";
  } catch {
    // Missing server settings: the page itself will say what is wrong.
  }
  if (!paused) return null;
  return (
    <p role="status" className="mb-4 rounded-lg border border-[var(--color-warning)] bg-[var(--color-surface)] px-4 py-3 text-sm font-medium">
      {PAUSED_NOTICE}
    </p>
  );
}
