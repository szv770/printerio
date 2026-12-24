import { AuthError, requireSession, type CurrentSession } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { isTeamRole, TEAM_ROLES, type TeamRole } from "./roles";

/**
 * The gate for /platform. EVERY platform page and EVERY platform server action calls requirePlatformRole() itself
 * (app/platform/platform-guard.test.ts fails when one does not): a layout check alone does not protect a Server Action.
 *
 * The role comes from a live profiles read made by getCurrentSession for this request, never from a token claim or
 * the browser, so removing somebody takes effect on their next click.
 */
export type PlatformSession = CurrentSession & { role: TeamRole };

/** Somebody on the team, second step NOT checked. Only for the two-step page and its actions. */
export async function requirePlatformPerson(): Promise<PlatformSession> {
  const session = await requireSession();
  const role = session.profile.platform_role;
  if (!isTeamRole(role)) throw new AuthError("FORBIDDEN", "Not on the platform team");
  return { ...session, role };
}

export interface SecondStep {
  /** An authenticator app is set up on this account. */
  hasFactor: boolean;
  /** This sign-in entered a code from it. */
  done: boolean;
}

/**
 * Supabase Auth MFA (TOTP). `aal` comes from the access token after getClaims() has verified it; the factor list
 * comes from getUser(), which asks the Auth server, so a removed authenticator counts at once.
 */
export async function secondStep(userId: string): Promise<SecondStep> {
  const supabase = await createClient();
  const [{ data: userData }, { data: claimsData }] = await Promise.all([supabase.auth.getUser(), supabase.auth.getClaims()]);
  const user = userData?.user;
  const hasFactor = user?.id === userId && (user.factors ?? []).some((f) => f.factor_type === "totp" && f.status === "verified");
  const claims = claimsData?.claims;
  return { hasFactor, done: hasFactor && claims?.sub === userId && claims.aal === "aal2" };
}

export async function requirePlatformRole(allowed: readonly TeamRole[] = TEAM_ROLES): Promise<PlatformSession> {
  const session = await requirePlatformPerson();
  if (!(await secondStep(session.userId)).done) {
    throw new AuthError("SECOND_STEP_REQUIRED", "Enter the code from your authenticator app first");
  }
  if (!allowed.includes(session.role)) throw new AuthError("FORBIDDEN", "Your platform role cannot do this");
  return session;
}
