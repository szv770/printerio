import { apiError } from "@/lib/api-errors";
import { loadLeasedConversion, requireAgent } from "@/lib/convert/agent-conversions";
import { conversionResultPath, MAX_CONVERTED_PDF_BYTES } from "@/lib/convert/conversions";
import { PRINT_JOBS_BUCKET } from "@/lib/storage";
import { fileBucket } from "@/lib/files/store";
import { readBodyCapped } from "@/lib/http/read-capped";
/**
 * See docs/agent-api.md. The lease holder sends the PDF (body: application/pdf, at most 100 MB, must start with %PDF-). Stored
 * at gateway-intake/<member>/<conversion id>.pdf; the member's file is deleted. The PDF is not trusted: the print action runs
 * the usual preflight, sanitize and Type 3 checks on it like on any uploaded PDF.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAgent(request);
  if (guard instanceof Response) return guard;
  const { agent, db } = guard;
  const conversion = await loadLeasedConversion(db, agent, (await params).id);
  if (conversion instanceof Response) return conversion;

  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_CONVERTED_PDF_BYTES) return apiError(413, "too_large", "The PDF is too large.");
  let pdf: Uint8Array | null;
  try {
    pdf = await readBodyCapped(request, MAX_CONVERTED_PDF_BYTES);
  } catch {
    return apiError(400, "invalid_body", "The PDF did not arrive.");
  }
  if (!pdf) return apiError(413, "too_large", "The PDF is too large.");
  if (new TextDecoder().decode(pdf.subarray(0, 5)) !== "%PDF-") return apiError(400, "invalid_body", "The body is not a PDF.");

  const resultPath = conversionResultPath(conversion.requested_by, conversion.id);
  const bucket = fileBucket(PRINT_JOBS_BUCKET);
  const { error: uploadError } = await bucket.upload(resultPath, pdf, { contentType: "application/pdf", upsert: true });
  if (uploadError?.code === "disk_full") return apiError(507, "disk_full", "The print server's disk is full, so the PDF could not be stored.");
  if (uploadError) return apiError(500, "internal_error", "Failed to store the PDF.");

  const { data: closed, error } = await db
    .from("file_conversions")
    .update({ status: "done", result_path: resultPath, lease_until: null })
    .eq("id", conversion.id)
    .eq("status", "claimed")
    .eq("claimed_by", agent.id)
    .select("id")
    .maybeSingle();
  if (error) return apiError(500, "internal_error", "Failed to finish the conversion.");
  await bucket.remove([conversion.source_path]);
  if (!closed) {
    await bucket.remove([resultPath]);
    return apiError(409, "wrong_state", "The conversion was given up before the PDF arrived.");
  }
  return Response.json({ ok: true });
}
