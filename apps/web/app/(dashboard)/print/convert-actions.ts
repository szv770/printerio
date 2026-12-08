"use server";

import { requireSessionOrRedirect } from "@/lib/auth/session";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { DEFAULT_MAX_UPLOAD_BYTES } from "@/lib/pdf/client-precheck";
import { PRINT_JOBS_BUCKET } from "@/lib/storage";
import { logger } from "@/lib/logger";
import {
  AGENT_ONLINE_MS,
  CONVERSION_MESSAGES,
  conversionSourcePath,
  expireStaleConversions,
  isOfficeExt,
  isOwnConversionSource,
  officeUploadLimit,
  viewConversion,
  type ConversionView,
} from "@/lib/convert/conversions";

/**
 * Word / Excel / PowerPoint on the print page (lib/convert/conversions.ts): 1) a signed upload slot for the file, 2) start the
 * conversion (the school's print agent does it, never this website process), 3) ask how it is going. Each checks the session
 * and membership; 1 and 2 are rate-limited per member and checked against the school's upload limit.
 */

const WINDOW_SECONDS = 10 * 60;
const MAX_PER_WINDOW = 30;

export type ConvertSlotState = { ok: true; path: string; token: string } | { ok: false; error: string };
export type StartConversionState = { ok: true; id: string } | { ok: false; error: string };

async function guard() {
  const session = await requireSessionOrRedirect();
  if (!session.membership) return { error: "You are not a member of any organization yet." } as const;
  const db = createServiceRoleClient();
  const { data: settings } = await db
    .from("organization_settings")
    .select("max_upload_size_bytes")
    .eq("organization_id", session.membership.organization_id)
    .maybeSingle();
  const maxBytes = officeUploadLimit(settings?.max_upload_size_bytes ?? DEFAULT_MAX_UPLOAD_BYTES);
  return { session, membership: session.membership, db, maxBytes } as const;
}

const tooLarge = (maxBytes: number) => `This file is larger than the ${Math.max(1, Math.round(maxBytes / (1024 * 1024)))} MB limit.`;

export async function createConvertUploadSlotAction(ext: string, claimedBytes: number): Promise<ConvertSlotState> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error! };
  if (!isOfficeExt(ext)) return { ok: false, error: "This kind of file cannot be converted." };
  if (typeof claimedBytes === "number" && claimedBytes > g.maxBytes) return { ok: false, error: tooLarge(g.maxBytes) };

  const { data: allowed, error: limitError } = await g.db.rpc("check_rate_limit", {
    p_key: `convert_file:user:${g.session.userId}`,
    p_max_count: MAX_PER_WINDOW,
    p_window_seconds: WINDOW_SECONDS,
  });
  if (limitError) logger.error("rate limit check failed", { userId: g.session.userId, error: limitError.message });
  else if (allowed === false) return { ok: false, error: "Too many files converted in a short time. Wait a few minutes and try again." };

  // Say so before the upload when no print server of this school is on: nothing could convert the file.
  const since = new Date(Date.now() - AGENT_ONLINE_MS).toISOString();
  const { count } = await g.db
    .from("agents")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", g.membership.organization_id)
    .eq("status", "active")
    .gte("last_seen_at", since);
  if (count === 0) return { ok: false, error: CONVERSION_MESSAGES.offline! };

  const path = conversionSourcePath(g.session.userId, ext);
  const { data, error } = await g.db.storage.from(PRINT_JOBS_BUCKET).createSignedUploadUrl(path);
  if (error || !data) return { ok: false, error: "Printio could not prepare the upload. Try again in a moment." };
  return { ok: true, path: data.path ?? path, token: data.token };
}

export async function startConversionAction(path: string, ext: string): Promise<StartConversionState> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error! };
  if (!isOfficeExt(ext) || !isOwnConversionSource(g.session.userId, ext, path)) return { ok: false, error: "That upload is not yours." };

  // The real size, from Storage (the browser's claim is not trusted).
  const slash = path.lastIndexOf("/");
  const { data: listed } = await g.db.storage.from(PRINT_JOBS_BUCKET).list(path.slice(0, slash), { search: path.slice(slash + 1), limit: 5 });
  const object = listed?.find((o) => o.name === path.slice(slash + 1));
  const size = Number((object?.metadata as { size?: number } | null | undefined)?.size ?? 0);
  if (!object || !(size > 0)) return { ok: false, error: "Your file didn't finish uploading. Check your connection and try again." };
  if (size > g.maxBytes) {
    await g.db.storage.from(PRINT_JOBS_BUCKET).remove([path]);
    return { ok: false, error: tooLarge(g.maxBytes) };
  }

  await expireStaleConversions(g.db, g.session.userId);
  const { data: row, error } = await g.db
    .from("file_conversions")
    .insert({ organization_id: g.membership.organization_id, requested_by: g.session.userId, ext, source_path: path, source_bytes: size })
    .select("id")
    .single();
  if (error?.code === "23505") {
    // One queued or claimed conversion per member (and each upload once): migration 0059's unique indexes.
    await g.db.storage.from(PRINT_JOBS_BUCKET).remove([path]);
    return { ok: false, error: CONVERSION_MESSAGES.busy! };
  }
  if (error || !row) {
    // Most likely before migration 0059 is applied: the converter is not set up yet, which is what the member is told.
    logger.error("could not queue a conversion", { userId: g.session.userId, error: error?.message });
    await g.db.storage.from(PRINT_JOBS_BUCKET).remove([path]);
    return { ok: false, error: CONVERSION_MESSAGES.not_installed! };
  }
  return { ok: true, id: row.id };
}

export async function conversionStatusAction(id: string): Promise<ConversionView> {
  const g = await guard();
  if ("error" in g) return { status: "failed", message: g.error! };
  return (await viewConversion(g.db, g.session.userId, String(id))) ?? { status: "failed", message: "That conversion is not yours." };
}
