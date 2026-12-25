import "server-only";
import { logger } from "@/lib/logger";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { covers, isMissingSupport, isSupportLevel, type SupportLevel } from "@/lib/support/levels";
import { requirePlatformRole, type PlatformSession } from "./access";
import type { TeamRole } from "./roles";

/**
 * THE one place that decides whether somebody on the Printio team may see or change something of one school.
 * Every page, action and route under app/platform/**\/support calls checkSupport() itself, on every request
 * (app/platform/platform-guard.test.ts fails when one does not). Nothing is cached: stopping or running out takes
 * effect on the next click.
 *
 * It takes, in order: a platform role, the second sign-in step, Owner or Developer (never a Secretary), what the
 * database says they have at THIS school now (a live 24-hour grant, or else "Look only" unless the school turned it
 * off), and a level that covers what is asked.
 */
export const SUPPORT_ROLES: readonly TeamRole[] = ["super_admin", "developer"];

export interface SupportAccess {
  session: PlatformSession;
  /** The school the grant belongs to. Loaders and changes take their school from here, never from a form. */
  organizationId: string;
  /** null: no 24-hour grant, only the school's Look only switch (no end time). */
  grantId: string | null;
  level: SupportLevel;
  expiresAt: string | null;
}

export type SupportRefusal = "role" | "none" | "level" | "needs-update" | "error";
export type SupportGate = { ok: true; access: SupportAccess } | { ok: false; reason: SupportRefusal };

export const REFUSED: Record<SupportRefusal, string> = {
  role: "Only the Owner and Developers can use support access.",
  none: "This school has not allowed this, or it has ended. Nothing was done.",
  level: "The school's access does not cover this. Nothing was done.",
  "needs-update": "The database needs an update first (migration 0067_support_access.sql).",
  error: "Access could not be checked. Nothing was done. Try again in a minute.",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Throws AuthError when the caller is not on the team or has not done the second step. */
export async function checkSupport(organizationId: string, need: SupportLevel): Promise<SupportGate> {
  const session = await requirePlatformRole();
  if (!SUPPORT_ROLES.includes(session.role)) return { ok: false, reason: "role" };
  if (typeof organizationId !== "string" || !UUID.test(organizationId)) return { ok: false, reason: "none" };

  const { data, error } = await createServiceRoleClient().rpc("support_live_grant", { p_organization_id: organizationId });
  if (error) {
    if (isMissingSupport(error)) return { ok: false, reason: "needs-update" };
    logger.error("could not read a support grant", { code: error.code });
    return { ok: false, reason: "error" };
  }
  const grant = Array.isArray(data) ? data[0] : null;
  if (!grant) return { ok: false, reason: "none" };
  if (!isSupportLevel(grant.level) || !covers(grant.level, need)) return { ok: false, reason: "level" };
  return { ok: true, access: { session, organizationId, grantId: grant.id, level: grant.level, expiresAt: grant.expires_at } };
}
