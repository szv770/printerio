import "server-only";
import { redirect } from "next/navigation";
import { AuthError } from "@/lib/auth/session";
import { routes } from "@/lib/routes";
import { requirePlatformPerson, requirePlatformRole, type PlatformSession } from "./access";
import type { TeamRole } from "./roles";

/** requirePlatformRole for a page or layout: sends the visitor somewhere sensible instead of throwing. */
export async function platformPage(allowed?: readonly TeamRole[]): Promise<PlatformSession> {
  try {
    return await requirePlatformRole(allowed);
  } catch (error) {
    if (!(error instanceof AuthError)) throw error;
    if (error.code === "UNAUTHENTICATED") redirect(routes.login);
    if (error.code === "SECOND_STEP_REQUIRED") redirect(routes.platformTwoStep);
    redirect(routes.start);
  }
}

/** For the two-step page only. */
export async function platformPersonPage(): Promise<PlatformSession> {
  try {
    return await requirePlatformPerson();
  } catch (error) {
    if (!(error instanceof AuthError)) throw error;
    redirect(error.code === "UNAUTHENTICATED" ? routes.login : routes.start);
  }
}
