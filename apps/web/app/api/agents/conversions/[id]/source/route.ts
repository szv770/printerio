import { apiError } from "@/lib/api-errors";
import { loadLeasedConversion, requireAgent } from "@/lib/convert/agent-conversions";
import { PRINT_JOBS_BUCKET } from "@/lib/storage";
import { fileBucket } from "@/lib/files/store";

/** See docs/agent-api.md. The member's Office file, as bytes, for the agent holding the lease. The website never opens it. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAgent(request);
  if (guard instanceof Response) return guard;
  const { agent, db } = guard;
  const conversion = await loadLeasedConversion(db, agent, (await params).id);
  if (conversion instanceof Response) return conversion;

  const { data: blob, error } = await fileBucket(PRINT_JOBS_BUCKET).download(conversion.source_path);
  if (error || !blob) return apiError(404, "not_found", "The file is no longer there.");
  return new Response(blob, {
    status: 200,
    headers: { "content-type": "application/octet-stream", "content-length": String(blob.size), "cache-control": "no-store" },
  });
}
