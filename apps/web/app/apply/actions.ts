"use server";

import { headers } from "next/headers";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { clientIpFrom, ipLimit } from "@/lib/auth/invite-rate-limit";
import { passesBotCheck, visitorHash } from "@/lib/apply/bot-check";
import { checkApplication, readApplyValues, type ApplyErrors, type ApplyValues } from "@/lib/apply/form";
import { takingApplications } from "@/lib/apply/open";
import { logger } from "@/lib/logger";

export interface ApplyState {
  /** Sent: show the thank-you screen. */
  sent?: boolean;
  closed?: boolean;
  error?: string;
  errors?: ApplyErrors;
  /** What was typed, so nothing has to be typed twice. */
  values?: ApplyValues;
}

const PER_VISITOR_A_DAY = 3;
const EVERYONE_A_DAY = 50;
const DAY_SECONDS = 24 * 3600;

/**
 * The one thing a visitor without an account can write (/apply). It creates nothing but a line for the team to read.
 * The answer is the same whether or not that email or school applied before: nothing is looked up.
 */
export async function submitApplicationAction(_prev: ApplyState, formData: FormData): Promise<ApplyState> {
  const verdict = await passesBotCheck(formData);
  // A robot that filled the hidden field is told it worked, and nothing is saved.
  if (verdict === "trap") return { sent: true };

  const values = readApplyValues(formData);
  if (verdict === "stale") return { values, error: "This page was open too long. Load it again, then send." };
  if (verdict === "too-fast") return { values, error: "That was very quick. Check your answers, then press Send again." };
  if (!(await takingApplications())) return { closed: true };

  const checked = checkApplication(values);
  if (!checked.ok) return { values, errors: checked.errors, error: "Check the marked fields." };

  const failed = { values, error: "We could not save this just now. Try again in a few minutes." };
  const db = createServiceRoleClient();
  const ip = clientIpFrom(await headers());
  // Counted only for a form that would be saved, so fixing a typo does not use up anybody's tries. Unlike the invite
  // limiter this one refuses when it cannot count: anyone on the internet can reach it.
  for (const [bucket, max] of [
    [`apply:visitor:${visitorHash(ip)}`, ipLimit(ip, PER_VISITOR_A_DAY)],
    ["apply:everyone", EVERYONE_A_DAY],
  ] as const) {
    const { data, error } = await db.rpc("check_rate_limit", { p_key: bucket, p_max_count: max, p_window_seconds: DAY_SECONDS });
    if (error) {
      logger.error("apply rate limit failed", { error: error.message });
      return failed;
    }
    if (!data) return { values, error: "We have received too many forms today. Please try again tomorrow." };
  }

  const { error } = await db.from("school_applications").insert(checked.application);
  if (error) {
    logger.error("could not save an application", { error: error.message });
    return failed;
  }
  return { sent: true };
}
