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
