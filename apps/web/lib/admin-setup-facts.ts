import "server-only";
import { createClient } from "@/lib/supabase/server";
import { requireOrgRole } from "@/lib/auth/session";
import type { SetupFacts } from "@/lib/admin-setup-checklist";

/** The two ticks the setup checklist needs beyond the Overview page's own counts. Org admins only, own school only. */
export async function loadSetupFacts(): Promise<SetupFacts> {
  const session = await requireOrgRole(["org_admin"]);
  const supabase = await createClient();
  const orgId = session.membership.organization_id;
  const [jobs, invitations] = await Promise.all([
    supabase.from("print_jobs").select("id", { count: "exact", head: true }).eq("organization_id", orgId).eq("status", "completed"),
    supabase.from("organization_invitations").select("id", { count: "exact", head: true }).eq("organization_id", orgId),
  ]);
  return { completedJobs: jobs.count ?? 0, invitations: invitations.count ?? 0 };
}
