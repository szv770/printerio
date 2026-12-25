import "server-only";
import { revalidatePath } from "next/cache";
import { logger } from "@/lib/logger";
import type { OpContext } from "@/lib/printers/admin-ops";
import { routes } from "@/lib/routes";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { recordSupport } from "./support-record";
import type { SupportAccess } from "./support-access";

export interface SupportActionState {
  error?: string;
  success?: string;
}

const NO_RECORD = "This could not be written to the school's record, so nothing was done. Try again.";

/** Record first, then do it, inside the granted school. The caller has just passed checkSupport(). */
export async function runSupport(
  access: SupportAccess,
  kind: "change" | "help",
  what: string,
  run: (ctx: OpContext) => Promise<{ error?: string; success?: string }>,
  done = "Done.",
): Promise<SupportActionState> {
  if (!(await recordSupport(access, { kind, needs: "fix", what }))) return { error: NO_RECORD };
  const ctx: OpContext = {
    db: createServiceRoleClient(),
    organizationId: access.organizationId,
    actorId: access.session.userId,
    // The school's record above is the trail; no second line in its activity log.
    audit: async () => {},
  };
  let result: { error?: string; success?: string };
  try {
    result = await run(ctx);
  } catch (error) {
    logger.error("a support change failed", { error: error instanceof Error ? error.message : String(error) });
    result = { error: "That did not work. Try again in a minute." };
  }
  if (result.error) await recordSupport(access, { kind: "failed", needs: "fix", what: `Did not work: ${what}` });
  revalidatePath(routes.platformSchool(access.organizationId));
  return result.error ? { error: result.error } : { success: result.success ?? done };
}

/** The school's own names, only for rows of that school: null for anybody else's id. */
export async function nameInSchool(
  organizationId: string,
  what: "printer" | "server" | "queue",
  id: string,
): Promise<string | null> {
  if (!id) return null;
  const db = createServiceRoleClient();
  if (what === "queue") {
    const { data } = await db.from("printer_profiles").select("label, printers!inner(organization_id)").eq("id", id).maybeSingle();
    return data && data.printers.organization_id === organizationId ? data.label : null;
  }
  const { data } = await db
    .from(what === "printer" ? "printers" : "agents")
    .select("name")
    .eq("id", id)
    .eq("organization_id", organizationId)
    .maybeSingle();
  return data?.name ?? null;
}
