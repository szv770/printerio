/**
 * Browser half of the resumable chunked upload (server: app/api/uploads/[token]/route.ts). No server imports: runs in the
 * browser. The file goes in 8 MB pieces; after a dropped connection it asks the server how much arrived and carries on
 * from there, waiting a little longer each time, so a flaky phone or school Wi-Fi still gets a big file through.
 */

export const UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024;
/** Server-side cap per request (a little room over the browser's chunk size). */
export const UPLOAD_CHUNK_MAX_BYTES = 16 * 1024 * 1024;

/** Waits between tries after a failure; the upload gives up after the last one (about 1.5 minutes in total). */
const RETRY_DELAYS_MS = [1000, 2000, 4000, 8000, 15000, 30000, 30000];

export type UploadProgress = { sent: number; total: number; resuming: boolean };

export type ChunkUploadResult =
  | { ok: true }
  | { ok: false; kind: "network"; sent: number; total: number }
  | { ok: false; kind: "expired" | "disk_full" | "refused"; sent: number; total: number };

export interface ChunkUploadDeps {
  fetch?: typeof fetch;
  wait?(ms: number): Promise<void>;
  onProgress?(p: UploadProgress): void;
  chunkBytes?: number;
}

type ServerReply = { offset?: number; done?: boolean; error?: string };

export async function uploadInChunks(token: string, file: Blob, deps: ChunkUploadDeps = {}): Promise<ChunkUploadResult> {
  const doFetch = deps.fetch ?? fetch;
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const chunk = deps.chunkBytes ?? UPLOAD_CHUNK_BYTES;
  const total = file.size;
  const url = `/api/uploads/${encodeURIComponent(token)}`;
  let offset = 0;
  let failures = 0;
  let resuming = false;

  const fail = (kind: "expired" | "disk_full" | "refused"): ChunkUploadResult => ({ ok: false, kind, sent: offset, total });

  /** After a dropped connection: ask where the server is. Null when even that request fails. */
  async function serverOffset(): Promise<number | null> {
    try {
      const res = await doFetch(url, { method: "GET", cache: "no-store" });
      if (!res.ok) return null;
      const body = (await res.json()) as ServerReply;
      return typeof body.offset === "number" ? body.offset : null;
    } catch {
      return null;
    }
  }

  while (offset < total) {
    deps.onProgress?.({ sent: offset, total, resuming });
    const piece = file.slice(offset, Math.min(total, offset + chunk));
    let res: Response | null = null;
    try {
      res = await doFetch(url, { method: "PUT", headers: { "upload-offset": String(offset), "content-type": "application/octet-stream" }, body: piece });
    } catch {
      res = null;
    }

    if (res && res.ok) {
      const body = (await res.json().catch(() => ({}))) as ServerReply;
      offset = typeof body.offset === "number" ? body.offset : offset + piece.size;
      failures = 0;
      resuming = false;
      if (body.done) break;
      continue;
    }
    if (res && res.status === 409) {
      // The server has a different amount than we thought (an earlier chunk did land): carry on from its offset.
      const body = (await res.json().catch(() => ({}))) as ServerReply;
      if (typeof body.offset === "number") {
        offset = body.offset;
        continue;
      }
    }
    if (res && res.status === 404) return fail("expired");
    if (res && res.status === 507) return fail("disk_full");
    if (res && res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) return fail("refused");

    // A dropped connection, a timeout or a server hiccup: wait, find out how much arrived, and resume.
    if (failures >= RETRY_DELAYS_MS.length) return { ok: false, kind: "network", sent: offset, total };
    resuming = true;
    deps.onProgress?.({ sent: offset, total, resuming });
    await wait(RETRY_DELAYS_MS[failures]!);
    failures++;
    const at = await serverOffset();
    if (at !== null) offset = at;
  }
  deps.onProgress?.({ sent: total, total, resuming: false });
  return { ok: true };
}

export function percent(p: UploadProgress): number {
  return p.total > 0 ? Math.min(100, Math.floor((p.sent / p.total) * 100)) : 0;
}
