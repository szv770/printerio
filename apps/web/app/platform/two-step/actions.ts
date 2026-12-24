"use server";

import { redirect } from "next/navigation";
import { logger } from "@/lib/logger";
import { requirePlatformPerson, secondStep } from "@/lib/platform/access";
import { routes } from "@/lib/routes";
import { createClient } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";

export interface TwoStepState {
  error?: string;
  /** Only while setting up: what the authenticator app needs. */
  setup?: { factorId: string; qr: string; secret: string };
}

const TRY_AGAIN = "That did not work. Try again.";

/** First visit: a new authenticator secret. Refused when an app is already set up. */
export async function startSetupAction(_prev: TwoStepState): Promise<TwoStepState> {
  const session = await requirePlatformPerson();
  if ((await secondStep(session.userId)).hasFactor) return { error: "An authenticator app is already set up. Reload the page." };

  const supabase = await createClient();
  // A half-finished setup (page closed before the code was typed) would block a new one.
  const { data: factors } = await supabase.auth.mfa.listFactors();
  for (const f of factors?.all ?? []) {
    if (f.factor_type === "totp" && f.status !== "verified") await supabase.auth.mfa.unenroll({ factorId: f.id });
  }
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: "Printio dashboard", issuer: "Printio" });
  if (error || !data) {
    logger.error("two-step setup failed", { code: error?.code });
    return { error: TRY_AGAIN };
  }
  const svg = data.totp.qr_code.replace(/^data:[^,]*,/, "");
  return { setup: { factorId: data.id, qr: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, secret: data.totp.secret } };
}

/** The six digits, both when finishing the setup and on every later visit. */
export async function verifyCodeAction(prev: TwoStepState, formData: FormData): Promise<TwoStepState> {
  const session = await requirePlatformPerson();
  const code = String(formData.get("code") ?? "").replace(/\s+/g, "");
  if (!/^\d{6}$/.test(code)) return { ...prev, error: "Enter the 6 digits from your authenticator app." };

  const service = createServiceRoleClient();
  const { data: allowed, error: limitError } = await service.rpc("check_rate_limit", {
    p_key: `platform_two_step:${session.userId}`,
    p_max_count: 10,
    p_window_seconds: 300,
  });
  if (limitError || !allowed) return { ...prev, error: "Too many tries. Wait a few minutes." };

  const supabase = await createClient();
  const { data: factors, error: listError } = await supabase.auth.mfa.listFactors();
  if (listError) return { ...prev, error: TRY_AGAIN };
  const existing = factors.totp[0]?.id;
  const factorId = existing ?? String(formData.get("factorId") ?? "");
  if (!factorId) return { error: "Start the setup again." };

  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
  if (error) return { ...prev, error: "That code is not right. Check the newest code in the app and try again." };

  if (!existing) {
    const { error: auditError } = await service.from("audit_logs").insert({
      organization_id: null,
      actor_id: session.userId,
      action: "platform.two_step_set_up",
      target_type: "profile",
      target_id: session.userId,
      metadata: {},
    });
    if (auditError) logger.error("could not record the two-step setup", { code: auditError.code });
  }
  redirect(routes.platform);
}
