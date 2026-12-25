/**
 * Browser half of the resumable chunked upload (server: app/api/uploads/[token]/route.ts). No server imports: runs in the
 * browser. The file goes in pieces: small ones first, bigger (up to 8 MB) while they go through quickly, smaller again after
 * a failure, so a slow or fussy connection still gets a big file through. After a failure it asks the server how much
 * arrived and carries on from there, waiting a little longer each time and switching between PUT and POST (some web filters
 * block PUT). The reason of a failure is told to the server (its log) and to the person.
 */

export const UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024;
const FIRST_CHUNK_BYTES = 1024 * 1024;
const SMALLEST_CHUNK_BYTES = 128 * 1024;
/** A piece that took less than this makes the next one twice as big. */
const FAST_PIECE_MS = 2000;
/** One piece may take this long; then it counts as dropped and a smaller one is tried. */
const PIECE_TIMEOUT_MS = 60_000;
/** Server-side cap per request (a little room over the browser's chunk size). */
export const UPLOAD_CHUNK_MAX_BYTES = 16 * 1024 * 1024;

/** Waits between tries after a failure; the upload gives up after the last one (about 1.5 minutes in total). */
const RETRY_DELAYS_MS = [1000, 2000, 4000, 8000, 15000, 30000, 30000];

export type UploadProgress = { sent: number; total: number; resuming: boolean };

export type ChunkUploadResult =
  | { ok: true }
  /** `why`: what went wrong last, e.g. "no answer", "timed out", "error 500 io". */
  | { ok: false; kind: "network" | "expired" | "disk_full" | "refused"; sent: number; total: number; why?: string };

export interface ChunkUploadDeps {
  fetch?: typeof fetch;
  wait?(ms: number): Promise<void>;
  onProgress?(p: UploadProgress): void;
  /** A fixed piece size (tests). Default: starts at 1 MB and adapts. */
  chunkBytes?: number;
  now?(): number;
}

type ServerReply = { offset?: number; done?: boolean; error?: string };

export async function uploadInChunks(token: string, file: Blob, deps: ChunkUploadDeps = {}): Promise<ChunkUploadResult> {
  const doFetch = deps.fetch ?? fetch;
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = deps.now ?? Date.now;
  let biggest = deps.chunkBytes ?? UPLOAD_CHUNK_BYTES;
  let chunk = deps.chunkBytes ?? FIRST_CHUNK_BYTES;
  let method: "PUT" | "POST" = "PUT";
  /** The way of sending that has worked in this upload; kept once found. */
  let works = null as "PUT" | "POST" | null;
  let why = "";
  const total = file.size;
  const url = `/api/uploads/${encodeURIComponent(token)}`;
  let offset = 0;
  let failures = 0;
  let resuming = false;

  const fail = (kind: "expired" | "disk_full" | "refused"): ChunkUploadResult => ({ ok: false, kind, sent: offset, total, ...(why ? { why } : {}) });

  /** After a dropped connection: ask where the server is. Null when even that request fails. */
  async function serverOffset(): Promise<number | null> {
    try {
      const query = new URLSearchParams({ why, piece: String(chunk), method, at: String(offset) });
      const res = await doFetch(`${url}?${query}`, { method: "GET", cache: "no-store", signal: AbortSignal.timeout(PIECE_TIMEOUT_MS) });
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
    const startedAt = now();
    try {
      res = await doFetch(url, {
        method,
        headers: { "upload-offset": String(offset), "content-type": "application/octet-stream" },
        body: piece,
        signal: AbortSignal.timeout(PIECE_TIMEOUT_MS),
      });
    } catch (e) {
      why = e instanceof Error && e.name === "TimeoutError" ? "timed out" : "no answer";
    }

    if (res && res.ok) {
      const body = (await res.json().catch(() => ({}))) as ServerReply;
      offset = typeof body.offset === "number" ? body.offset : offset + piece.size;
      failures = 0;
      resuming = false;
      why = "";
      works = method;
      if (now() - startedAt < FAST_PIECE_MS) chunk = Math.min(biggest, chunk * 2);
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
    if (res) {
      const body = (await res.clone().json().catch(() => ({}))) as ServerReply;
      why = `error ${res.status}${typeof body.error === "string" ? ` ${body.error}` : ""}`;
    }
    if (res && res.status === 404) return fail("expired");
    if (res && res.status === 507) return fail("disk_full");
    if (res && res.status >= 400 && res.status < 500 && ![403, 405, 408, 413, 429].includes(res.status)) return fail("refused");

    // A dropped connection, a timeout or a server hiccup: wait, find out how much arrived, and resume.
    if (failures >= RETRY_DELAYS_MS.length) return { ok: false, kind: "network", sent: offset, total, why };
    resuming = true;
    deps.onProgress?.({ sent: offset, total, resuming });
    await wait(RETRY_DELAYS_MS[failures]!);
    failures++;
    const at = await serverOffset();
    if (at !== null) offset = at;
    // Do not grow back to a size that just failed.
    const smallest = Math.min(chunk, SMALLEST_CHUNK_BYTES);
    biggest = Math.max(smallest, Math.ceil(chunk / 2));
    chunk = Math.max(smallest, Math.ceil(chunk / 4));
    method = works ?? (method === "PUT" ? "POST" : "PUT");
  }
  deps.onProgress?.({ sent: total, total, resuming: false });
  return { ok: true };
}

export function percent(p: UploadProgress): number {
  return p.total > 0 ? Math.min(100, Math.floor((p.sent / p.total) * 100)) : 0;
}
