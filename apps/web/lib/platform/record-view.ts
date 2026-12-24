import "server-only";
import { logger } from "@/lib/logger";
import type { createServiceRoleClient } from "@/lib/supabase/service-role";
import type { PlatformSession } from "./access";

/**
 * Every look at one school's page goes in the audit log. organization_id is null on purpose: these are platform rows,
 * which a school's admin can neither read (so their Activity page never fills with "Someone who left") nor forge.
 * The school is the target. No email, name or page content is stored.
 */
export async function recordSchoolView(db: ReturnType<typeof createServiceRoleClient>, session: PlatformSession, schoolId: string): Promise<boolean> {
  const { error } = await db.from("audit_logs").insert({
    organization_id: null,
    actor_id: session.userId,
    action: "platform.school_viewed",
    target_type: "organization",
    target_id: schoolId,
    metadata: { role: session.role },
  });
  if (error) logger.error("could not record a platform view of a school", { code: error.code });
  return !error;
}
