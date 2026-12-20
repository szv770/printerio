/**
 * Where the gateway puts a document a print dialog sent, before asking the web app to turn it into a job.
 *
 * Since the move of every file onto the print server's own disk (owner, 2026-12-17), the gateway no longer writes to
 * Supabase Storage: it hands the bytes to the web app (PUT /api/gateway/intake, same bearer secret as every other
 * gateway call), which saves them under gateway-intake/<deviceId>/<random>.pdf and answers with that path. The gateway
 * then calls /api/gateway/jobs/finalize with the path, as before. The web app chooses the file name, never the gateway.
 */

export interface IntakeStorage {
  /** Stores the PDF for this device and returns its path (gateway-intake/<deviceId>/<file>). Throws on failure. */
  upload(deviceId: string, bytes: Buffer): Promise<string>;
}

/** The web app refused the document for good (retrying the same bytes will not help). */
export class IntakeRefusedError extends Error {
  constructor(
    readonly reason: "bad_pdf" | "too_large" | "invalid_request" | "revoked" | "inactive_member" | "unknown_device",
    message: string,
  ) {
    super(message);
  }
}

export interface WebIntakeOptions {
  baseUrl: string;
  /** The bearer credential: a fixed value, or a function read on every call (the server key can be re-read). */
  secret: string | (() => string);
  /** Called on a 401, so the caller can re-read the server key (the agent may have rotated it). */
  onUnauthorized?: () => void;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  onWarn?: (msg: string, fields?: Record<string, unknown>) => void;
}

const DEFAULT_TIMEOUT = 120_000;
const INTAKE_PATH = /^gateway-intake\/([0-9a-f-]{36})\/[0-9a-zA-Z._-]{1,100}$/;

export function createWebIntakeStorage(opts: WebIntakeOptions): IntakeStorage {
  const f = opts.fetchImpl ?? fetch;
  const base = opts.baseUrl.replace(/\/+$/, "");
  const warn = opts.onWarn ?? (() => {});
  return {
    async upload(deviceId, bytes) {
      let res: Response;
      try {
        res = await f(`${base}/api/gateway/intake?deviceId=${encodeURIComponent(deviceId)}`, {
          method: "PUT",
          headers: { authorization: `Bearer ${typeof opts.secret === "function" ? opts.secret() : opts.secret}`, "content-type": "application/pdf" },
          body: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
          // Never follow a redirect with the secret attached.
          redirect: "error",
          signal: AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT),
        });
      } catch (err) {
        throw new Error(`intake upload failed: web app unreachable (${err instanceof Error ? err.message : String(err)})`);
      }
      let json: Record<string, unknown> = {};
      try {
        const parsed: unknown = await res.json();
        if (parsed && typeof parsed === "object") json = parsed as Record<string, unknown>;
      } catch {
        // not JSON: the status alone decides
      }
      const message = typeof json.message === "string" ? json.message : undefined;
      if (res.status === 201 || res.status === 200) {
        const path = json.storagePath;
        if (typeof path !== "string" || INTAKE_PATH.exec(path)?.[1] !== deviceId) {
          throw new Error("intake upload failed: the web app answered with an unexpected path");
        }
        return path;
      }
      if (res.status === 401) {
        warn("web API rejected the gateway credentials (401): is this server revoked, or its key rotated? (or check GATEWAY_SHARED_SECRET on both sides)");
        opts.onUnauthorized?.();
        throw new Error("intake upload failed: the web app rejected the gateway credentials");
      }
      if (res.status === 404 && json.error === undefined) {
        // An older web app without the intake route (Next.js answers its own 404 page, not our JSON).
        warn("the web app has no /api/gateway/intake route: update the Printio web app (Update server) to match this gateway");
        throw new Error("intake upload failed: the web app is older than this gateway");
      }
      if (res.status === 422) throw new IntakeRefusedError("bad_pdf", message ?? "The file could not be read as a PDF.");
      if (res.status === 413) throw new IntakeRefusedError("too_large", message ?? "The document is larger than the upload limit.");
      if (res.status === 400) throw new IntakeRefusedError("invalid_request", message ?? "The request was not understood.");
      if (res.status === 404 && json.error === "unknown_device") throw new IntakeRefusedError("unknown_device", message ?? "This device is not registered.");
      if (res.status === 403 && (json.error === "revoked" || json.error === "inactive_member")) {
        throw new IntakeRefusedError(json.error, message ?? "This device can no longer print.");
      }
      throw new Error(`intake upload failed: the web app answered ${res.status}${typeof json.error === "string" ? ` (${json.error})` : ""}`);
    },
  };
}
