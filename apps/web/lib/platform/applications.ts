import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { inviteStatus, type InviteStatus } from "@/lib/auth/invite-link";
import { isMissingTable } from "@/lib/school-pause";

/** Applications from /apply, for the Owner and Secretary. Read with the service role, after the role check. */
export type ApplicationRow = Database["public"]["Tables"]["school_applications"]["Row"];
export type ApplicationStatus = "new" | "approved" | "declined";

export const STATUS_WORDS: Record<ApplicationStatus, string> = { new: "New", approved: "Approved", declined: "Declined" };

/** Who may see applications and add schools. A Developer may not. */
export const APPLICATION_ROLES = ["super_admin", "secretary"] as const;

const MAX_LISTED = 200;
export const APPLICATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** New ones first, then newest first. */
export function sortApplications<T extends { status: string; created_at: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => Number(b.status === "new") - Number(a.status === "new") || b.created_at.localeCompare(a.created_at));
}

export async function countNewApplications(db: SupabaseClient<Database>): Promise<number> {
  const { count, error } = await db.from("school_applications").select("id", { count: "exact", head: true }).eq("status", "new");
  return error ? 0 : (count ?? 0);
}

export type ApplicationsResult =
  | { state: "ok"; applications: ApplicationRow[]; taking: boolean }
  | { state: "needs-update" | "error" };

export async function loadApplications(db: SupabaseClient<Database>): Promise<ApplicationsResult> {
  const [waiting, rest, setting] = await Promise.all([
    // The new ones are asked for on their own, so a long history can never push one off the page.
    db.from("school_applications").select("*").eq("status", "new").order("created_at", { ascending: false }).limit(MAX_LISTED),
    db.from("school_applications").select("*").neq("status", "new").order("created_at", { ascending: false }).limit(MAX_LISTED),
    db.from("platform_settings").select("taking_applications").maybeSingle(),
  ]);
  const error = waiting.error ?? rest.error ?? setting.error;
  if (error) return { state: isMissingTable(error) ? "needs-update" : "error" };
  return {
    state: "ok",
    applications: sortApplications([...(waiting.data ?? []), ...(rest.data ?? [])]),
    taking: setting.data?.taking_applications === true,
  };
}

export async function loadApplication(
  db: SupabaseClient<Database>,
  id: string,
): Promise<{ state: "ok"; application: ApplicationRow } | { state: "not-found" | "needs-update" | "error" }> {
  if (!APPLICATION_ID.test(id)) return { state: "not-found" };
  const { data, error } = await db.from("school_applications").select("*").eq("id", id).maybeSingle();
  if (error) return { state: isMissingTable(error) ? "needs-update" : "error" };
  return data ? { state: "ok", application: data } : { state: "not-found" };
}

export async function personName(db: SupabaseClient<Database>, userId: string | null): Promise<string | null> {
  if (!userId) return null;
  const { data } = await db.from("profiles").select("display_name, email").eq("id", userId).maybeSingle();
  return data?.display_name || data?.email || null;
}

export interface FirstAdminInvite {
  code: string;
  email: string;
  status: InviteStatus;
}

export async function loadFirstAdminInvite(db: SupabaseClient<Database>, invitationId: string | null): Promise<FirstAdminInvite | null> {
  if (!invitationId) return null;
  const { data } = await db.from("organization_invitations").select("code, email, uses_count, max_uses, expires_at").eq("id", invitationId).maybeSingle();
  if (!data?.code) return null;
  return {
    code: data.code,
    email: data.email ?? "",
    status: inviteStatus({ usesCount: data.uses_count, maxUses: data.max_uses, expiresAt: data.expires_at }),
  };
}

/** Read only: has anybody become this school's admin yet? Null when it cannot be read. */
export async function schoolHasAdmin(db: SupabaseClient<Database>, organizationId: string): Promise<boolean | null> {
  const { count, error } = await db
    .from("organization_members")
    .select("user_id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .eq("role", "org_admin");
  return error ? null : (count ?? 0) > 0;
}
