import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

/**
 * May this person edit a printer's allowed list? Read with the service role (the caller passes it), always scoped to the
 * caller's own organization, so a printer id from another organization is simply "no".
 * - org admin: yes, everything (open/restricted, visible, managers).
 * - a manager of THIS printer: yes, add and remove plain members only.
 * - anyone else: null.
 */
export async function checkPrinterListRights(
  db: SupabaseClient<Database>,
  o: { printerId: string; userId: string; organizationId: string; role: string },
): Promise<{ isAdmin: boolean } | null> {
  const { data: printer } = await db.from("printers").select("id").eq("id", o.printerId).eq("organization_id", o.organizationId).maybeSingle();
  if (!printer) return null;
  if (o.role === "org_admin") return { isAdmin: true };
  const { data: row } = await db
    .from("printer_members")
    .select("is_manager")
    .eq("printer_id", o.printerId)
    .eq("user_id", o.userId)
    .eq("organization_id", o.organizationId)
    .maybeSingle();
  return row?.is_manager ? { isAdmin: false } : null;
}
