import "server-only";
import { randomUUID } from "node:crypto";
import { PRINT_JOBS_BUCKET } from "@/lib/storage";
import { fileBucket } from "@/lib/files/store";

/**
 * Big-file uploads. The browser asks for an upload slot (a small request), sends the file to the print server's disk in
 * resumable chunks (app/api/uploads/[token]), and the actions then receive only the staged path. The staged file lives
 * under gateway-intake/<userId>/ (the daily cleanup sweeps that prefix after a day). The slot names the exact size, and
 * size is enforced HERE again against the organization limit, never trusted from the browser.
 */

export { DIRECT_UPLOAD_THRESHOLD_BYTES } from "@/lib/pdf/direct-upload";

export function stagedPathFor(userId: string, id: string = randomUUID()): string {
  return `gateway-intake/${userId}/${id}.pdf`;
}

/** Only a path this very user was given a slot for (uuid file name, no traversal) is ever read back. */
export function isOwnStagedPath(userId: string, path: unknown): path is string {
  if (typeof path !== "string") return false;
  const prefix = `gateway-intake/${userId}/`;
  if (!path.startsWith(prefix)) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$/.test(path.slice(prefix.length));
}

export type UploadSlotResult = { ok: true; path: string; token: string } | { ok: false; error: string };

export async function createUploadSlot(userId: string, sizeBytes: number, path: string = stagedPathFor(userId)): Promise<UploadSlotResult> {
  if (!Number.isInteger(sizeBytes) || sizeBytes <= 0) return { ok: false, error: "This file is empty." };
  const { data, error } = fileBucket(PRINT_JOBS_BUCKET).createSignedUploadToken(path, sizeBytes);
  if (error || !data) return { ok: false, error: "Printio could not prepare the upload. Try again in a moment." };
  return { ok: true, path: data.path, token: data.token };
}

const tooLarge = (maxBytes: number) => `This file is larger than the ${Math.max(1, Math.round(maxBytes / (1024 * 1024)))} MB limit.`;
const NOT_THERE = "Your file didn't finish uploading. Check your connection and submit again.";

export type StagedPdfResult = { ok: true; bytes: Uint8Array } | { ok: false; error: string };

/** Reads a staged upload back with the service role, refusing (and deleting) anything over the organization limit. */
export async function loadStagedPdf(userId: string, path: unknown, maxBytes: number): Promise<StagedPdfResult> {
  if (!isOwnStagedPath(userId, path)) return { ok: false, error: NOT_THERE };
  const bucket = fileBucket(PRINT_JOBS_BUCKET);

  // Cheap size check first, so an oversized file is never pulled into memory.
  const storedSize = await bucket.size(path);
  if (typeof storedSize === "number" && storedSize > maxBytes) {
    await bucket.remove([path]);
    return { ok: false, error: tooLarge(maxBytes) };
  }

  const { data: blob, error } = await bucket.download(path);
  if (error || !blob || blob.size === 0) return { ok: false, error: NOT_THERE };
  if (blob.size > maxBytes) {
    await bucket.remove([path]);
    return { ok: false, error: tooLarge(maxBytes) };
  }
  return { ok: true, bytes: new Uint8Array(await blob.arrayBuffer()) };
}
