import "server-only";
import { logger } from "@/lib/logger";
import type { createServiceRoleClient } from "@/lib/supabase/service-role";

/**
 * How far a school has got, ticked from real data. Counts only (head queries): no names, documents or people, so it
 * needs no support access.
 */
export interface SetupStep {
  label: string;
  done: boolean;
}

type Db = ReturnType<typeof createServiceRoleClient>;
type Counted = PromiseLike<{ count: number | null; error: { code?: string } | null }>;

export async function loadSetupProgress(db: Db, organizationId: string): Promise<SetupStep[] | null> {
  const head = { count: "exact", head: true } as const;
  const org = organizationId;
  const jobs = (test: boolean) =>
    db.from("print_jobs").select("*", head).eq("organization_id", org).eq("is_test_print", test).eq("status", "completed");
  const steps: [string, Counted][] = [
    ["Admin signed in", db.from("organization_members").select("*", head).eq("organization_id", org).eq("role", "org_admin").eq("status", "active")],
    ["Print server connected", db.from("agents").select("*", head).eq("organization_id", org).not("last_seen_at", "is", null)],
    ["Printer added", db.from("printers").select("*", head).eq("organization_id", org)],
    ["Test page printed", jobs(true)],
    ["First real job printed", jobs(false)],
    ["First phone or computer set up", db.from("member_devices").select("*", head).eq("organization_id", org).not("first_seen_at", "is", null)],
  ];
  const results = await Promise.all(steps.map(([, query]) => query));
  const failed = results.find((r) => r.error);
  if (failed) {
    logger.error("could not read setup progress", { code: failed.error?.code });
    return null;
  }
  return steps.map(([label], i) => ({ label, done: (results[i]!.count ?? 0) > 0 }));
}
