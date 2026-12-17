/**
 * Short-lived signed tokens for the print server's files: a download link (what Supabase's createSignedUrl gave) and an
 * upload slot (what createSignedUploadUrl gave). HMAC-SHA256 over a small JSON body; the key comes from
 * PRINTIO_FILES_SECRET, or else is derived from the service-role key the server already has, so no new setup step.
 * A token names exactly one bucket + key and expires; it carries nothing else a holder could change.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { isFileBucket, isSafeKey, type FileBucketName } from "@/lib/files/paths";

export type DownloadClaims = { t: "d"; b: FileBucketName; k: string; exp: number; dl?: string };
export type UploadClaims = { t: "u"; b: FileBucketName; k: string; exp: number; size: number };
export type FileClaims = DownloadClaims | UploadClaims;

function secretKey(env: NodeJS.ProcessEnv = process.env): Buffer {
  const own = env.PRINTIO_FILES_SECRET?.trim();
  if (own) return createHash("sha256").update(`printio-files:${own}`).digest();
  const service = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!service) throw new Error("PRINTIO_FILES_SECRET (or SUPABASE_SERVICE_ROLE_KEY) must be set to sign file links.");
  return createHash("sha256").update(`printio-files-derived:${service}`).digest();
}

const b64 = (buf: Buffer) => buf.toString("base64url");

export function signFileToken(claims: FileClaims, env: NodeJS.ProcessEnv = process.env): string {
  const body = b64(Buffer.from(JSON.stringify(claims), "utf8"));
  const mac = b64(createHmac("sha256", secretKey(env)).update(body).digest());
  return `${body}.${mac}`;
}

/** The claims, or null for anything forged, malformed, expired or naming an unsafe key. */
export function verifyFileToken(token: unknown, now: number = Date.now(), env: NodeJS.ProcessEnv = process.env): FileClaims | null {
  if (typeof token !== "string" || token.length > 2000) return null;
  const dot = token.indexOf(".");
  if (dot <= 0 || dot !== token.lastIndexOf(".")) return null;
  const body = token.slice(0, dot);
  const given = Buffer.from(token.slice(dot + 1), "base64url");
  const expected = createHmac("sha256", secretKey(env)).update(body).digest();
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  let claims: unknown;
  try {
    claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  const c = (claims ?? {}) as { t?: unknown; b?: unknown; k?: unknown; exp?: unknown; size?: unknown; dl?: unknown };
  if ((c.t !== "d" && c.t !== "u") || !isFileBucket(c.b) || !isSafeKey(c.k) || typeof c.exp !== "number") return null;
  if (c.exp * 1000 < now) return null;
  if (c.t === "u" && (typeof c.size !== "number" || !Number.isInteger(c.size) || c.size <= 0)) return null;
  if (c.t === "d" && c.dl !== undefined && typeof c.dl !== "string") return null;
  return c as unknown as FileClaims;
}

export const nowSeconds = (now: number = Date.now()) => Math.floor(now / 1000);
