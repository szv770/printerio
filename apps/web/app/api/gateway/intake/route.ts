import { randomUUID } from "node:crypto";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { logger } from "@/lib/logger";
import { PRINT_JOBS_BUCKET } from "@/lib/storage";
import { DISK_FULL_MESSAGE, fileBucket } from "@/lib/files/store";
import { authenticateGateway, gatewayError, loadUsableDevice } from "@/lib/gateway/http";

/**
 * PUT /api/gateway/intake?deviceId=<uuid> - the IPP gateway hands over a document a print dialog sent (the raw PDF
 * bytes are the request body). It is saved on this server's own disk (lib/files/store.ts) at
 * gateway-intake/<deviceId>/<random>.pdf, and the answer names that path; the gateway then calls
 * /api/gateway/jobs/finalize with it, exactly as it did when it uploaded to Supabase Storage itself.
 *
 * Same bearer secret as every other gateway route. The device must be registered, not turned off, and belong to an
 * active member, so a leaked secret alone cannot write files for made-up devices. The file name is always chosen here
 * (never taken from the request), and the body is capped at MAX_INTAKE_BYTES (the old bucket's limit) while it is
 * read, so an oversized or endless body is refused without being held in memory.
 */
const MAX_INTAKE_BYTES = 100 * 1024 * 1024;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TOO_BIG = "The document is larger than the 100 MB upload limit.";

type BodyRead = { ok: true; bytes: Uint8Array } | { ok: false; response: Response };

/** Reads the whole body, stopping as soon as it passes `limit` bytes. */
async function readCapped(request: Request, limit: number): Promise<BodyRead> {
  const declared = request.headers.get("content-length");
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > limit)) {
    return { ok: false, response: gatewayError(413, "too_large", TOO_BIG) };
  }
  if (!request.body) return { ok: true, bytes: new Uint8Array(0) };
  const reader = request.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      return { ok: false, response: gatewayError(413, "too_large", TOO_BIG) };
    }
    parts.push(value);
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    bytes.set(p, at);
    at += p.byteLength;
  }
  return { ok: true, bytes };
}

/** A PDF starts with "%PDF-" (some writers put a little junk first; the PDF spec readers allow up to 1 KB). */
function looksLikePdf(bytes: Uint8Array): boolean {
  const head = Buffer.from(bytes.subarray(0, 1024)).toString("latin1");
  return head.includes("%PDF-");
}

export async function PUT(request: Request) {
  const caller = await authenticateGateway(request);
  if (caller instanceof Response) return caller;

  const deviceId = new URL(request.url).searchParams.get("deviceId") ?? "";
  if (!UUID.test(deviceId)) return gatewayError(400, "invalid_request", "deviceId must be a device id.");

  const supabase = createServiceRoleClient();
  try {
    // Checked before the body is read: an unknown or turned-off device costs no disk and no memory.
    const lookup = await loadUsableDevice(supabase, deviceId, caller);
    if (!lookup.ok) return lookup.response;

    const body = await readCapped(request, MAX_INTAKE_BYTES);
    if (!body.ok) return body.response;
    if (body.bytes.byteLength === 0) return gatewayError(400, "invalid_request", "The document is empty.");
    if (!looksLikePdf(body.bytes)) return gatewayError(422, "bad_pdf", "The file could not be read as a PDF.");

    // The id in the path is the VERIFIED device's, never the raw query value.
    const storagePath = `gateway-intake/${lookup.device.id}/${randomUUID()}.pdf`;
    const { error } = await fileBucket(PRINT_JOBS_BUCKET).upload(storagePath, body.bytes, { contentType: "application/pdf" });
    if (error) {
      logger.error("gateway intake: could not save the document", { deviceId, code: error.code, error: error.message });
      if (error.code === "disk_full") return gatewayError(507, "disk_full", DISK_FULL_MESSAGE);
      return gatewayError(500, "internal_error", "Could not save the document on the print server. Try again.");
    }
    return Response.json({ storagePath, sizeBytes: body.bytes.byteLength }, { status: 201 });
  } catch (err) {
    logger.error("gateway intake failed", { deviceId, error: err instanceof Error ? err.message : String(err) });
    return gatewayError(500, "internal_error", "Something went wrong on our side. Try again.");
  }
}
