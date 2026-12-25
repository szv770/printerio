import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { getServiceRoleEnv } from "@/lib/env";

/**
 * Everything that keeps robots off /apply, behind passesBotCheck(). To add Cloudflare Turnstile later, verify its
 * token inside that function; nothing else changes.
 *
 * Two quiet checks today: a hidden field a person never sees, and a signed stamp of when the form was shown (a form
 * filled faster than a person can read it is not a person).
 */
export const TRAP_FIELD = "website";
export const STAMP_FIELD = "shown";
export const MIN_FILL_MS = 3_000;
export const MAX_AGE_MS = 48 * 3600_000;

export type BotVerdict = "ok" | "trap" | "too-fast" | "stale";

/** Derived from a key the server already has, so there is no new setting to make. */
function key(purpose: string): Buffer {
  return createHash("sha256").update(`printio-apply:${purpose}:${getServiceRoleEnv().SUPABASE_SERVICE_ROLE_KEY}`).digest();
}

const sign = (value: string) => createHmac("sha256", key("form")).update(value).digest("base64url");

export function formStamp(now: number = Date.now()): string {
  return `${now}.${sign(String(now))}`;
}

export async function passesBotCheck(formData: FormData, now: number = Date.now()): Promise<BotVerdict> {
  if (String(formData.get(TRAP_FIELD) ?? "") !== "") return "trap";
  const [at = "", mac = ""] = String(formData.get(STAMP_FIELD) ?? "").split(".");
  const expected = Buffer.from(sign(at));
  const given = Buffer.from(mac);
  if (!/^\d+$/.test(at) || given.length !== expected.length || !timingSafeEqual(given, expected)) return "stale";
  const age = now - Number(at);
  if (age > MAX_AGE_MS) return "stale";
  return age < MIN_FILL_MS ? "too-fast" : "ok";
}

/** What the limit is counted against: a keyed hash, so the address itself is never written down. */
export function visitorHash(ip: string): string {
  return createHmac("sha256", key("visitor")).update(ip).digest("hex").slice(0, 32);
}
