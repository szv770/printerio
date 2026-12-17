import "server-only";
import { randomUUID } from "node:crypto";
import { PRINT_JOBS_BUCKET } from "@/lib/storage";
import { fileBucket } from "@/lib/files/store";
import type { createServiceRoleClient } from "@/lib/supabase/service-role";
import { OFFICE_EXTENSIONS, OFFICE_NOT_INSTALLED_MESSAGE, type OfficeExtension } from "./file-kind";

/**
 * Office files -> PDF through the school's own print AGENT (migration 0058, apps/agent/src/convert-worker.ts). The website runs
 * as SYSTEM on the print server, so it never opens an Office file: it only stores the bytes, keeps the row, and hands bytes to
 * and from the agent. The agent converts as the limited printio-svc account with LibreOffice blocked from the network.
 *
 * Flow: the browser uploads the file to the print server's disk in chunks (gateway-intake/<user>/<uuid>.<ext>; the daily cleanup removes
 * leftovers there after a day), startConversion adds a queued row, the agent claims and converts, the PDF is stored at
 * gateway-intake/<user>/<conversion id>.pdf, and the browser, asking every couple of seconds, gets a short-lived link to it.
 */

type Db = ReturnType<typeof createServiceRoleClient>;

/** An agent holds a claimed conversion this long (download + LibreOffice's 60 s limit + upload). */
export const CONVERSION_LEASE_SECONDS = 180;
/** Nobody claimed it in this time: the print server is off, out of date, or its convert worker is switched off. */
export const QUEUED_GIVE_UP_MS = 60_000;
/** A claimed conversion with no answer this long after its lease ran out is given up (claimed rows are never handed out again). */
export const CLAIMED_GRACE_MS = 30_000;
/** A print server counts as on when it reported in within this time (agents.last_seen_at is its heartbeat). */
export const AGENT_ONLINE_MS = 3 * 60_000;
export const MAX_CONVERTED_PDF_BYTES = 100 * 1024 * 1024;
/** Office files are opened by LibreOffice on the print server, so they get a lower cap than PDFs (the school's limit if lower). */
export const MAX_OFFICE_BYTES = 25 * 1024 * 1024;
export const officeUploadLimit = (schoolMaxBytes: number) => Math.min(schoolMaxBytes, MAX_OFFICE_BYTES);

export const CONVERSION_MESSAGES: Record<string, string> = {
  not_installed: OFFICE_NOT_INSTALLED_MESSAGE,
  timeout: "Converting this file took longer than a minute, so the print server stopped. Save it as PDF and print that instead.",
  failed: "The print server could not convert this file. It may be damaged or password-protected. Save it as PDF and print that instead.",
  not_office: "This file is not really a Word, Excel or PowerPoint file, even though it is named like one.",
  too_large: "This file is too large for the print server to convert. Save it as PDF and print that instead.",
  expired:
    "The print server did not pick up the file. It may be off, or need the latest update. Save the file as PDF and print that for now.",
  busy: "You already have a file being turned into a PDF. Wait for it to finish, then try again.",
  offline: "The print server is not on right now, so Word, Excel and PowerPoint files cannot be converted. Save the file as PDF and print that.",
};

export function isOfficeExt(ext: unknown): ext is OfficeExtension {
  return typeof ext === "string" && (OFFICE_EXTENSIONS as readonly string[]).includes(ext);
}

export function conversionSourcePath(userId: string, ext: OfficeExtension, id: string = randomUUID()): string {
  return `gateway-intake/${userId}/${id}.${ext}`;
}

export function isOwnConversionSource(userId: string, ext: OfficeExtension, path: unknown): path is string {
  if (typeof path !== "string") return false;
  const m = /^gateway-intake\/([^/]+)\/([0-9a-f-]{36})\.([a-z]{3,4})$/.exec(path);
  return !!m && m[1] === userId && m[3] === ext;
}

export function conversionResultPath(userId: string, conversionId: string): string {
  return `gateway-intake/${userId}/${conversionId}.pdf`;
}

/** What the browser is told about a conversion it asked for. */
export type ConversionView =
  | { status: "pending" }
  | { status: "failed"; message: string }
  | { status: "done"; url: string; path: string };

/**
 * The state of one conversion as the member who asked sees it. A conversion waiting too long is given up here (so a print
 * server that is off or out of date never leaves the member waiting forever). Never another member's row: `null`.
 */
export async function viewConversion(db: Db, userId: string, id: string, now = Date.now()): Promise<ConversionView | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  const { data: row } = await db
    .from("file_conversions")
    .select("id, requested_by, status, error_code, result_path, created_at, lease_until, source_path")
    .eq("id", id)
    .maybeSingle();
  if (!row || row.requested_by !== userId) return null;
  if (row.status === "done" && row.result_path) {
    const { data } = await fileBucket(PRINT_JOBS_BUCKET).createSignedUrl(row.result_path, 120);
    if (!data?.signedUrl) return { status: "failed", message: CONVERSION_MESSAGES.failed! };
    return { status: "done", url: data.signedUrl, path: row.result_path };
  }
  if (row.status === "failed") return { status: "failed", message: CONVERSION_MESSAGES[row.error_code ?? "failed"] ?? CONVERSION_MESSAGES.failed! };
  const waitedTooLong =
    (row.status === "queued" && now - new Date(row.created_at).getTime() > QUEUED_GIVE_UP_MS) ||
    (row.status === "claimed" && !!row.lease_until && now - new Date(row.lease_until).getTime() > CLAIMED_GRACE_MS);
  if (waitedTooLong) {
    const { data: given } = await db
      .from("file_conversions")
      .update({ status: "failed", error_code: "expired", lease_until: null })
      .eq("id", row.id)
      .eq("status", row.status)
      .select("id")
      .maybeSingle();
    if (given) await fileBucket(PRINT_JOBS_BUCKET).remove([row.source_path]);
    return { status: "failed", message: CONVERSION_MESSAGES.expired! };
  }
  return { status: "pending" };
}

/**
 * Gives up this member's conversions that waited too long (the same rule as viewConversion), so a tab closed mid-conversion
 * does not block the member's next one: the database allows one queued or claimed conversion per member.
 */
export async function expireStaleConversions(db: Db, userId: string, now = Date.now()): Promise<void> {
  const stale = [
    db
      .from("file_conversions")
      .update({ status: "failed", error_code: "expired", lease_until: null })
      .eq("requested_by", userId)
      .eq("status", "queued")
      .lt("created_at", new Date(now - QUEUED_GIVE_UP_MS).toISOString())
      .select("source_path"),
    db
      .from("file_conversions")
      .update({ status: "failed", error_code: "expired", lease_until: null })
      .eq("requested_by", userId)
      .eq("status", "claimed")
      .lt("lease_until", new Date(now - CLAIMED_GRACE_MS).toISOString())
      .select("source_path"),
  ];
  const paths = (await Promise.all(stale)).flatMap((r) => (r.data ?? []).map((row) => row.source_path));
  if (paths.length) await fileBucket(PRINT_JOBS_BUCKET).remove(paths);
}
