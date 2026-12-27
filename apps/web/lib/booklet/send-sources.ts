import { DIRECT_UPLOAD_THRESHOLD_BYTES, stageLargeFile, type StageDeps } from "@/lib/pdf/direct-upload";
import type { UploadProgress } from "@/lib/files/upload-protocol";

/** All the files of one booklet together. Checked in the browser before anything is sent, and again by the server action. */
export const MAX_TOTAL_BYTES = 90 * 1024 * 1024;
export const TOO_LARGE_TOGETHER = "These files are too large to combine in one go. Use fewer or smaller files.";

const REUSE_MS = 20 * 60 * 1000;

export type SentPaths = WeakMap<File, { path: string; at: number }>;

/**
 * Which files travel inside the form: small ones, while they stay under the limit TOGETHER. Next.js cuts any request that
 * passes the proxy off at 10 MB, so a form holding every file of a booklet failed as soon as they added up to more.
 */
export function fitsInForm(sizes: number[]): boolean[] {
  let inForm = 0;
  return sizes.map((size) => {
    if (inForm + size > DIRECT_UPLOAD_THRESHOLD_BYTES) return false;
    inForm += size;
    return true;
  });
}

/**
 * Puts every file of the booklet into `data`: as `file-i`, or uploaded to the print server first (resumable pieces) as
 * `staged-i`. `sent` remembers uploads, so pressing Build again does not send the same file twice.
 */
export async function sendSources(
  data: FormData,
  files: File[],
  sent: SentPaths,
  deps: Pick<StageDeps, "getSlot" | "upload"> & { onProgress?(p: UploadProgress): void; now?(): number },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const now = deps.now ?? Date.now;
  if (files.reduce((n, f) => n + f.size, 0) > MAX_TOTAL_BYTES) return { ok: false, error: TOO_LARGE_TOGETHER };
  const inForm = fitsInForm(files.map((f) => f.size));
  const toUpload = files.filter((_, i) => !inForm[i]);
  const total = toUpload.reduce((n, f) => n + f.size, 0);
  let done = 0;
  for (const [i, file] of files.entries()) {
    if (inForm[i]) {
      data.set(`file-${i}`, file);
      continue;
    }
    const before = sent.get(file);
    let path = before && now() - before.at < REUSE_MS ? before.path : null;
    if (!path) {
      const already = done;
      const r = await stageLargeFile(file, {
        getSlot: deps.getSlot,
        ...(deps.upload ? { upload: deps.upload } : {}),
        onProgress: (p) => deps.onProgress?.({ sent: already + p.sent, total, resuming: p.resuming }),
      });
      if (!r.ok) return r;
      path = r.path;
      sent.set(file, { path, at: now() });
    }
    done += file.size;
    data.set(`staged-${i}`, path);
  }
  return { ok: true };
}
