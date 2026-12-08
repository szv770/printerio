"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireSessionOrRedirect } from "@/lib/auth/session";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { isPrinterManager } from "@/lib/printers/access";
import { routes } from "@/lib/routes";

/**
 * Add / remove people on a restricted printer's list (migration 0058). Who may: an org admin (anyone, as member or
 * manager), or a manager of THIS printer (plain members only; no other admin rights). Checked here with the service
 * role, then the write goes through the person's OWN client so RLS checks it again. Never trusts the form.
 */
async function authorize(printerId: string) {
  const session = await requireSessionOrRedirect();
  if (!session.membership) return null;
  const orgId = session.membership.organization_id;
  const service = createServiceRoleClient();
  const { data: printer } = await service.from("printers").select("id, organization_id, name").eq("id", printerId).maybeSingle();
  if (!printer || printer.organization_id !== orgId) return null;
  const isAdmin = session.membership.role === "org_admin";
  const isManager = isAdmin ? false : await isPrinterManager(service, { printerId, userId: session.userId, organizationId: orgId });
  if (!isAdmin && !isManager) return null;
  return { session, orgId, isAdmin, printer, service };
}

export async function addPrinterMemberAction(formData: FormData): Promise<void> {
  const printerId = String(formData.get("printerId") ?? "");
  const userId = String(formData.get("userId") ?? "");
  const ctx = await authorize(printerId);
  if (!ctx || !userId) return;
  // Only an admin may make a manager.
  const role = ctx.isAdmin && formData.get("role") === "manager" ? "manager" : "member";
  // The person must be an active member of this school (RLS checks it too).
  const { data: member } = await ctx.service
    .from("organization_members")
    .select("user_id")
    .eq("organization_id", ctx.orgId)
    .eq("user_id", userId)
    .eq("status", "active")
    .maybeSingle();
  if (!member) return;
  const supabase = await createClient();
  const { error } = await supabase
    .from("printer_access")
    .upsert({ printer_id: printerId, organization_id: ctx.orgId, user_id: userId, role, added_by: ctx.session.userId }, { onConflict: "printer_id,user_id" });
  if (!error) {
    await ctx.service.from("audit_logs").insert({
      organization_id: ctx.orgId,
      actor_id: ctx.session.userId,
      action: "printer_access.added",
      target_type: "printers",
      target_id: printerId,
      metadata: { userId, role },
    });
  }
  revalidatePath(routes.printerAccess(printerId));
}

export async function removePrinterMemberAction(formData: FormData): Promise<void> {
  const printerId = String(formData.get("printerId") ?? "");
  const userId = String(formData.get("userId") ?? "");
  const ctx = await authorize(printerId);
  if (!ctx || !userId) return;
  const supabase = await createClient();
  // A manager's delete only reaches 'member' rows (RLS); say the same here so the intent is plain.
  let q = supabase.from("printer_access").delete().eq("printer_id", printerId).eq("user_id", userId);
  if (!ctx.isAdmin) q = q.eq("role", "member");
  const { error } = await q;
  if (!error) {
    await ctx.service.from("audit_logs").insert({
      organization_id: ctx.orgId,
      actor_id: ctx.session.userId,
      action: "printer_access.removed",
      target_type: "printers",
      target_id: printerId,
      metadata: { userId },
    });
  }
  revalidatePath(routes.printerAccess(printerId));
}
