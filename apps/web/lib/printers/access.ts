import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

/**
 * Who may print to a printer (migration 0058, docs/PLAN-2026-12-08.md round 5).
 * - access_mode 'everyone': everybody in the organization prints (today's behaviour).
 * - 'restricted': org admins and the people on printer_members (members and managers) print. Everyone else either does
 *   not see it at all (visible_to_all false, the default; RLS also hides it) or sees it greyed out (visible_to_all true).
 */
export type PrinterAccess = "print" | "see" | "hidden";

export interface PrinterAccessInput {
  accessMode: string | null | undefined;
  visibleToAll: boolean | null | undefined;
  isOrgAdmin: boolean;
  onList: boolean;
}

export function printerAccess(i: PrinterAccessInput): PrinterAccess {
  if (i.accessMode !== "restricted") return "print";
  if (i.isOrgAdmin || i.onList) return "print";
  return i.visibleToAll ? "see" : "hidden";
}

/** The printer ids this user is on the list of, and which of those they manage. Never throws: an error means "none". */
export async function readPrinterLists(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<{ onList: Set<string>; manages: Set<string> }> {
  const onList = new Set<string>();
  const manages = new Set<string>();
  const { data, error } = await supabase.from("printer_members").select("printer_id, is_manager").eq("user_id", userId);
  if (error || !data) return { onList, manages };
  for (const r of data) {
    onList.add(r.printer_id);
    if (r.is_manager) manages.add(r.printer_id);
  }
  return { onList, manages };
}

/** The line a member sees on a printer they can see but not use. */
export const PRINTER_NOT_ALLOWED_MESSAGE = "You are not on this printer's list. Ask a printer manager to add you.";

/**
 * May this member still print to this printer profile? Approving a held job re-asks this (security review L2): the member
 * may have been taken off a restricted printer's list after they sent it. Fails closed: a read error means no.
 */
export async function memberMayStillPrint(
  db: SupabaseClient<Database>,
  organizationId: string,
  userId: string,
  printerProfileId: string | null,
): Promise<boolean> {
  if (!printerProfileId) return true; // no printer chosen yet: nothing to re-check
  const { data: profile, error } = await db
    .from("printer_profiles")
    .select("printers!inner(id, organization_id, access_mode, visible_to_all)")
    .eq("id", printerProfileId)
    .maybeSingle();
  if (error || !profile || profile.printers.organization_id !== organizationId) return false;
  if (profile.printers.access_mode !== "restricted") return true;
  const [{ data: member, error: memberError }, { data: listed, error: listError }] = await Promise.all([
    db.from("organization_members").select("role").eq("organization_id", organizationId).eq("user_id", userId).maybeSingle(),
    db.from("printer_members").select("user_id").eq("printer_id", profile.printers.id).eq("user_id", userId).maybeSingle(),
  ]);
  if (memberError || listError) return false;
  return (
    printerAccess({
      accessMode: "restricted",
      visibleToAll: profile.printers.visible_to_all,
      isOrgAdmin: member?.role === "org_admin",
      onList: !!listed,
    }) === "print"
  );
}
