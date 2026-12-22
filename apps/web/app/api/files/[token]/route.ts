import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { fileBucket } from "@/lib/files/store";
import { contentTypeFor } from "@/lib/files/paths";
import { verifyFileToken } from "@/lib/files/tokens";

/**
 * GET /api/files/<token> - serves one file from the print server's disk for a short-lived signed link (what Supabase's
 * signed URLs did). The token names exactly one bucket + key and expires (lib/files/tokens.ts); nothing in the request
 * can widen it. Used by the browser (open a job's PDF, previews) and by the print agent (it downloads the job here).
 */
function plain(status: number, message: string): Response {
  return new Response(message, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
}

const SAFE_HEADERS = {
  "cache-control": "private, no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
} as const;

function disposition(name: string | undefined): string {
  if (!name) return "inline";
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const claims = verifyFileToken(token);
  if (!claims || claims.t !== "d") return plain(404, "This link has expired. Go back and open the file again.");

  const bucket = fileBucket(claims.b);
  const headers = { ...SAFE_HEADERS, "content-type": contentTypeFor(claims.k), "content-disposition": disposition(claims.dl) };

  const onDisk = await bucket.locate(claims.k);
  if (onDisk) {
    const { size } = await stat(onDisk);
    const body = Readable.toWeb(createReadStream(onDisk)) as unknown as ReadableStream;
    return new Response(body, { status: 200, headers: { ...headers, "content-length": String(size) } });
  }

  // An old file still in Supabase Storage (before the move): read it through the store's fallback.
  const { data } = await bucket.download(claims.k);
  if (!data) return plain(404, "This file is no longer kept on the print server.");
  return new Response(data, { status: 200, headers: { ...headers, "content-length": String(data.size) } });
}
