/**
 * Browser side of a big-file upload (server side: lib/jobs/staged-upload.ts). A large file does not go inside the form
 * post: the browser asks for an upload slot (a small request; the server checks the user, the rate limit and the size
 * limit), sends the file to the print server in resumable chunks (lib/files/upload-protocol.ts), then submits only
 * the staged path. Every failure names its cause.
 */
import { uploadInChunks, type ChunkUploadResult, type UploadProgress } from "@/lib/files/upload-protocol";

/** Files at or below this still go inside the form post (one round trip). */
export const DIRECT_UPLOAD_THRESHOLD_BYTES = 3_500_000;

export const UPLOAD_NETWORK_FAILED =
  "Your file didn't reach Printio: the connection dropped while uploading it. Nothing was printed. Check your connection and press the button again.";
export const UPLOAD_SERVER_FAILED = "The print server could not save the file. Nothing was printed. Try again; if it keeps happening, tell your Printio admin.";
export const UPLOAD_EXPIRED = "The upload took too long and its link ran out. Nothing was printed. Press the button again.";
export const UPLOAD_DISK_FULL = "The print server's disk is full, so it cannot take this file. Nothing was printed. Ask your Printio admin to free up space.";
export const UPLOAD_REFUSED = "The print server refused the file. Nothing was printed. Press the button again; if it keeps happening, tell your Printio admin.";

export function uploadDroppedAt(sent: number, total: number): string {
  const pct = total > 0 ? Math.floor((sent / total) * 100) : 0;
  return `The connection dropped at ${pct}% and did not come back. Nothing was printed. Check your connection and press the button again.`;
}

export type StageResult = { ok: true; path: string } | { ok: false; error: string };

export interface StageDeps {
  getSlot(claimedBytes: number): Promise<{ ok: true; path: string; token: string } | { ok: false; error: string }>;
  /** Overridable in tests. Defaults to the chunked uploader. */
  upload?(token: string, file: Blob, onProgress?: (p: UploadProgress) => void): Promise<ChunkUploadResult>;
  onProgress?(p: UploadProgress): void;
}

export async function stageLargeFile(file: File, deps: StageDeps): Promise<StageResult> {
  let slot;
  try {
    slot = await deps.getSlot(file.size);
  } catch {
    return { ok: false, error: UPLOAD_NETWORK_FAILED };
  }
  if (!slot.ok) return { ok: false, error: slot.error };

  const upload = deps.upload ?? ((token: string, f: Blob, onProgress?: (p: UploadProgress) => void) => uploadInChunks(token, f, { onProgress }));
  let result: ChunkUploadResult;
  try {
    result = await upload(slot.token, file, deps.onProgress);
  } catch {
    return { ok: false, error: UPLOAD_NETWORK_FAILED };
  }
  if (result.ok) return { ok: true, path: slot.path };
  if (result.kind === "expired") return { ok: false, error: UPLOAD_EXPIRED };
  if (result.kind === "disk_full") return { ok: false, error: UPLOAD_DISK_FULL };
  if (result.kind === "refused") return { ok: false, error: result.why ? `${UPLOAD_REFUSED} (Reason: ${result.why})` : UPLOAD_REFUSED };
  const text = result.why?.startsWith("error 5") ? UPLOAD_SERVER_FAILED : result.sent > 0 ? uploadDroppedAt(result.sent, result.total) : UPLOAD_NETWORK_FAILED;
  return { ok: false, error: result.why ? `${text} (Reason: ${result.why})` : text };
}
