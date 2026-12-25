import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { logger } from "@/lib/logger";
import { isMissingTable } from "@/lib/school-pause";

/** Is the Owner taking applications? No unless the switch is on; also no before migration 0068 or on a failed read. */
export async function takingApplications(): Promise<boolean> {
  try {
    const { data, error } = await createServiceRoleClient().from("platform_settings").select("taking_applications").maybeSingle();
    if (error && !isMissingTable(error)) logger.warn("could not read whether applications are open", { error: error.message });
    return data?.taking_applications === true;
  } catch (error) {
    logger.warn("could not read whether applications are open", { error: error instanceof Error ? error.message : String(error) });
    return false;
  }
}
