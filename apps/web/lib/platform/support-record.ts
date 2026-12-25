import "server-only";
import { logger } from "@/lib/logger";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import type { SupportLevel } from "@/lib/support/levels";
import type { SupportAccess } from "./support-access";
import { ROLE_NAMES } from "./roles";

/**
 * Writes one line in the record the school's admin reads (support_events, 0067). NO RECORD, NO ACTION: callers do
 * nothing when this returns false. The database also refuses the line when the grant has ended meanwhile.
 */
export async function recordSupport(
  access: SupportAccess,
  entry: { kind: "view" | "change" | "help" | "document" | "failed"; needs: SupportLevel; what: string },
): Promise<boolean> {
  const { session } = access;
  const name = session.profile.display_name?.trim() || "Printio team member";
  const { error } = await createServiceRoleClient()
    .from("support_events")
    .insert({
      organization_id: access.organizationId,
      grant_id: access.grantId,
      actor_id: session.userId,
      actor_name: `${name} (${ROLE_NAMES[session.role]})`.slice(0, 200),
      kind: entry.kind,
      needs: entry.needs,
      what: entry.what.slice(0, 300),
    });
  if (error) logger.error("could not record support access", { code: error.code });
  return !error;
}
