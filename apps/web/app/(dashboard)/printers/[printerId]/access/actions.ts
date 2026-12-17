"use server";

import { revalidatePath } from "next/cache";
import { requireSessionOrRedirect } from "@/lib/auth/session";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { routes } from "@/lib/routes";
import { logger } from "@/lib/logger";
import { checkPrinterListRights } from "@/lib/printers/list-rights";
import { BIG_JOB_SHEETS_MAX } from "@/lib/jobs/big-job";

export interface PrinterAccessState {
  error?: string;
  success?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = (v: FormDataEntryValue | null) => {
  const s = String(v ?? "").trim();
  return UUID.test(s) ? s : null;
};

/**
 * Every change to who may print to a printer goes through here (printer_members has no write policy for members).
 * The caller's rights are checked first (lib/printers/list-rights.ts): org admins change everything; a printer manager
 * only adds and removes plain members of THAT printer. Only active members of the same organization can be added.
 */
async function rightsFor(printerId: string | null) {
  const session = await requireSessionOrRedirect();
  if (!session.membership || !printerId) return null;
  const db = createServiceRoleClient();
  const rights = await checkPrinterListRights(db, { printerId, userId: session.userId, organizationId: session.membership.organization_id, role: session.membership.role });
  return rights ? { session, db, rights, organizationId: session.membership.organization_id, printerId } : null;
}

export async function savePrinterAccessSettingsAction(_prev: PrinterAccessState, formData: FormData): Promise<PrinterAccessState> {
  const r = await rightsFor(id(formData.get("printerId")));
  if (!r || !r.rights.isAdmin) return { error: "Only an administrator can change this." };
  const accessMode = formData.get("accessMode") === "restricted" ? "restricted" : "everyone";
  const visibleToAll = formData.get("visibleToAll") === "on";
  const { error } = await r.db
    .from("printers")
    .update({ access_mode: accessMode, visible_to_all: visibleToAll })
    .eq("id", r.printerId)
    .eq("organization_id", r.organizationId);
  if (error) {
    logger.error("printer access settings save failed", { printerId: r.printerId, error: error.message });
    return { error: "Couldn't save. Try again." };
  }
  revalidatePath(routes.printerAccess(r.printerId));
  return { success: "Saved." };
}

export async function addPrinterMemberAction(_prev: PrinterAccessState, formData: FormData): Promise<PrinterAccessState> {
  const r = await rightsFor(id(formData.get("printerId")));
  if (!r) return { error: "You can't change this printer's list." };
  const userId = id(formData.get("userId"));
  if (!userId) return { error: "Choose a person." };
  const { data: member } = await r.db
    .from("organization_members")
    .select("user_id")
    .eq("organization_id", r.organizationId)
    .eq("user_id", userId)
    .eq("status", "active")
    .maybeSingle();
  if (!member) return { error: "That person is not in your organization." };
  const { error } = await r.db
    .from("printer_members")
    .upsert({ printer_id: r.printerId, user_id: userId, organization_id: r.organizationId, added_by: r.session.userId }, { onConflict: "printer_id,user_id", ignoreDuplicates: true });
  if (error) {
    logger.error("printer member add failed", { printerId: r.printerId, error: error.message });
    return { error: "Couldn't add. Try again." };
  }
  revalidatePath(routes.printerAccess(r.printerId));
  return { success: "Added." };
}

export async function removePrinterMemberAction(_prev: PrinterAccessState, formData: FormData): Promise<PrinterAccessState> {
  const r = await rightsFor(id(formData.get("printerId")));
  if (!r) return { error: "You can't change this printer's list." };
  const userId = id(formData.get("userId"));
  if (!userId) return { error: "Choose a person." };
  let q = r.db.from("printer_members").delete().eq("printer_id", r.printerId).eq("user_id", userId).eq("organization_id", r.organizationId);
  // A manager removes plain members only; managers are added and removed by an administrator.
  if (!r.rights.isAdmin) q = q.eq("is_manager", false);
  const { error } = await q;
  if (error) {
    logger.error("printer member remove failed", { printerId: r.printerId, error: error.message });
    return { error: "Couldn't remove. Try again." };
  }
  revalidatePath(routes.printerAccess(r.printerId));
  return { success: "Removed." };
}

export async function setPrinterManagerAction(_prev: PrinterAccessState, formData: FormData): Promise<PrinterAccessState> {
  const r = await rightsFor(id(formData.get("printerId")));
  if (!r || !r.rights.isAdmin) return { error: "Only an administrator can choose printer managers." };
  const userId = id(formData.get("userId"));
  if (!userId) return { error: "Choose a person." };
  const isManager = formData.get("isManager") === "true";
  const { error } = await r.db
    .from("printer_members")
    .update({ is_manager: isManager })
    .eq("printer_id", r.printerId)
    .eq("user_id", userId)
    .eq("organization_id", r.organizationId);
  if (error) {
    logger.error("printer manager change failed", { printerId: r.printerId, error: error.message });
    return { error: "Couldn't save. Try again." };
  }
  revalidatePath(routes.printerAccess(r.printerId));
  return { success: isManager ? "Now a printer manager." : "No longer a printer manager." };
}

/** This printer's own big-job limits (migration 0063): its managers and org admins. Empty = the organization's limit. */
export async function savePrinterBigJobLimitsAction(_prev: PrinterAccessState, formData: FormData): Promise<PrinterAccessState> {
  const r = await rightsFor(id(formData.get("printerId")));
  if (!r) return { error: "You can't change this printer." };
  const read = (name: string): number | null | "bad" => {
    const raw = String(formData.get(name) ?? "").trim().replace(/,/g, "");
    if (raw === "") return null;
    if (!/^[0-9]+$/.test(raw)) return "bad";
    const n = Number(raw);
    return n >= 1 && n <= BIG_JOB_SHEETS_MAX ? n : "bad";
  };
  const bw = read("bigJobBwSheets");
  const color = read("bigJobColorSheets");
  if (bw === "bad" || color === "bad") return { error: `Enter whole numbers of sheets from 1 to ${BIG_JOB_SHEETS_MAX.toLocaleString("en-US")}, or leave a box empty.` };
  const { error } = await r.db
    .from("printers")
    .update({ big_job_bw_sheets: bw, big_job_color_sheets: color })
    .eq("id", r.printerId)
    .eq("organization_id", r.organizationId);
  if (error) {
    logger.error("printer big-job limits save failed", { printerId: r.printerId, error: error.message });
    return { error: "Couldn't save. Try again." };
  }
  revalidatePath(routes.printerAccess(r.printerId));
  return { success: "Saved." };
}
