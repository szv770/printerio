import { z } from "zod";
import { apiError } from "@/lib/api-errors";
import { loadLeasedConversion, requireAgent } from "@/lib/convert/agent-conversions";
import { PRINT_JOBS_BUCKET } from "@/lib/storage";
import { fileBucket } from "@/lib/files/store";

/** Codes only: the website words the message for the member (lib/convert/conversions.ts CONVERSION_MESSAGES). */
const bodySchema = z.object({ code: z.enum(["not_installed", "timeout", "failed", "not_office", "too_large"]) }).strict();

/** See docs/agent-api.md. The lease holder could not convert the file; the member's file is deleted. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAgent(request);
  if (guard instanceof Response) return guard;
  const { agent, db } = guard;
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return apiError(400, "invalid_body", "The body must be JSON.");
  }
  const body = bodySchema.safeParse(raw);
  if (!body.success) return apiError(400, "invalid_body", "The body must be { code } with a known code.");
  const conversion = await loadLeasedConversion(db, agent, (await params).id);
  if (conversion instanceof Response) return conversion;

  const { error } = await db
    .from("file_conversions")
    .update({ status: "failed", error_code: body.data.code, lease_until: null })
    .eq("id", conversion.id)
    .eq("status", "claimed")
    .eq("claimed_by", agent.id);
  if (error) return apiError(500, "internal_error", "Failed to record the failure.");
  await fileBucket(PRINT_JOBS_BUCKET).remove([conversion.source_path]);
  return Response.json({ ok: true });
}
