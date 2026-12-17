import { fileBucket } from "@/lib/files/store";
import { verifyFileToken } from "@/lib/files/tokens";
import { UPLOAD_CHUNK_MAX_BYTES } from "@/lib/files/upload-protocol";

/**
 * Resumable chunked upload to the print server's disk (replaces Supabase's signed upload URL).
 * - GET  /api/uploads/<token>  -> { offset, size }   how many bytes have arrived (resume point)
 * - PUT  /api/uploads/<token>  with header Upload-Offset: <n> and the raw chunk as the body -> { offset, size, done }
 * The token comes from a server action that already checked the user, the rate limit and the organization's size limit;
 * it names one bucket + key and the exact total size, so a client can never write more, or anywhere else.
 * Chunks stay under Cloudflare's 100 MB request cap (the browser sends 8 MB).
 */
function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

function uploadClaims(token: string) {
  const claims = verifyFileToken(token);
  return claims && claims.t === "u" ? claims : null;
}

export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const claims = uploadClaims((await params).token);
  if (!claims) return json(404, { error: "expired" });
  const offset = await fileBucket(claims.b).uploadOffset(claims.k, claims.size);
  return json(200, { offset, size: claims.size });
}

export async function PUT(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const claims = uploadClaims((await params).token);
  if (!claims) return json(404, { error: "expired" });
  const offset = Number(request.headers.get("upload-offset"));
  if (!Number.isInteger(offset) || offset < 0) return json(400, { error: "bad_offset" });
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > UPLOAD_CHUNK_MAX_BYTES) return json(413, { error: "chunk_too_big" });

  const chunk = new Uint8Array(await request.arrayBuffer());
  if (chunk.byteLength === 0 || chunk.byteLength > UPLOAD_CHUNK_MAX_BYTES) return json(413, { error: "chunk_too_big" });

  const result = await fileBucket(claims.b).appendChunk(claims.k, claims.size, offset, chunk);
  if (result.ok) return json(200, { offset: result.offset, size: claims.size, done: result.done });
  if (result.reason === "mismatch") return json(409, { error: "offset_mismatch", offset: result.offset, size: claims.size });
  if (result.reason === "too_big") return json(413, { error: "too_big", offset: result.offset, size: claims.size });
  if (result.reason === "disk_full") return json(507, { error: "disk_full", offset: result.offset, size: claims.size });
  return json(500, { error: "io", offset: result.offset, size: claims.size });
}
