/**
 * Pure rules for a PDF shared into Printio from another app (Android share sheet -> the web app manifest's
 * share_target -> the service worker). No browser APIs are touched at import time.
 *
 * `checkSharedFile`, `buildShareRedirect` and `handleShare` are written to be SELF-CONTAINED (they reference no
 * module-level names): lib/pwa/sw-source.ts embeds their source text into the service worker, so the code the
 * unit tests exercise is the code the worker runs. Do not make them depend on imports or outer constants.
 */

/**
 * The service worker's own ceiling: deliberately generous, in step with the framework's 100 MB upload ceiling
 * (serverActions.bodySizeLimit in next.config.ts). The worker cannot know the organization's real limit; the Print form
 * checks the shared file against that limit (precheckSelectedFile) and says so in its own words. This one only stops
 * something absurd from being copied into the browser's storage.
 */
export const SHARE_MAX_BYTES = 100 * 1024 * 1024;

export const SHARE_TARGET_PATH = "/share-target";

export type ShareFailure = "notpdf" | "toolarge" | "empty" | "many" | "nofile" | "storage" | "notready";
export type ShareOutcome = { ok: true; id: string } | { ok: false; reason: ShareFailure };

/**
 * Accept by mime type OR by name (Android often labels a Drive/Files PDF "application/octet-stream" or ""): PDFs, pictures,
 * text and Office files, the kinds the print form converts (lib/convert/file-kind.ts; share.test.ts checks the two agree).
 * The reason code stays "notpdf" for anything else, so old links keep working.
 */
export function checkSharedFile(
  file: { name: string; size: number; type: string },
  maxBytes: number,
): { ok: true } | { ok: false; reason: "notpdf" | "empty" | "toolarge" } {
  const type = String(file.type || "").toLowerCase();
  const byType =
    type === "application/pdf" ||
    /^image\/(jpeg|png|webp|heic|heif)$/.test(type) ||
    type === "text/plain" ||
    type === "application/msword" ||
    type === "application/rtf" ||
    type === "text/rtf" ||
    type === "application/vnd.ms-excel" ||
    type === "application/vnd.ms-powerpoint" ||
    type.indexOf("application/vnd.openxmlformats-officedocument.") === 0 ||
    type.indexOf("application/vnd.oasis.opendocument.") === 0;
  const byName = /\.(pdf|jpe?g|png|webp|heic|heif|txt|docx?|xlsx?|pptx?|odt|ods|odp|rtf)$/i.test(String(file.name || ""));
  if (!byType && !byName) return { ok: false, reason: "notpdf" };
  if (!(file.size > 0)) return { ok: false, reason: "empty" };
  if (file.size > maxBytes) return { ok: false, reason: "toolarge" };
  return { ok: true };
}

/** A path only (never an absolute URL), so it works behind any host or proxy. */
export function buildShareRedirect(outcome: ShareOutcome): string {
  if (outcome.ok) return "/print?shared=" + encodeURIComponent(outcome.id);
  return "/print?share=" + outcome.reason;
}

export interface ShareDeps {
  put: (entry: { id: string; name: string; size: number; blob: Blob; at: number }) => Promise<void>;
  now: () => number;
  uuid: () => string;
  check: typeof checkSharedFile;
  redirect: typeof buildShareRedirect;
  maxBytes: number;
}

/** The whole share-target request: read the form, vet ONE file, keep it, answer 303 to the print page. */
export async function handleShare(request: Request, deps: ShareDeps): Promise<Response> {
  const see = (outcome: ShareOutcome) =>
    new Response(null, { status: 303, headers: { Location: deps.redirect(outcome) } });
  let files: File[];
  try {
    const form = await request.formData();
    files = form.getAll("file").filter((v): v is File => typeof v !== "string");
  } catch {
    return see({ ok: false, reason: "nofile" });
  }
  const [file, ...others] = files;
  if (!file) return see({ ok: false, reason: "nofile" });
  if (others.length > 0) return see({ ok: false, reason: "many" });
  const verdict = deps.check(file, deps.maxBytes);
  if (!verdict.ok) return see({ ok: false, reason: verdict.reason });
  const id = deps.uuid();
  try {
    await deps.put({ id, name: file.name, size: file.size, blob: file, at: deps.now() });
  } catch {
    return see({ ok: false, reason: "storage" });
  }
  return see({ ok: true, id });
}

export function isValidShareId(id: string): boolean {
  return /^[A-Za-z0-9-]{8,64}$/.test(id);
}

/** Plain-words message for ?share=<code>, or null for a code we do not know. `limitBytes` is the figure the worker enforces. */
export function shareNotice(code: string | null, limitBytes: number): string | null {
  switch (code) {
    case "toolarge":
      return `That file is too big to share into Printio (limit ${Math.round(limitBytes / (1024 * 1024))} MB). Choose it on this page instead.`;
    case "notpdf":
      return "Printio prints PDFs, pictures, text files, and Word, Excel and PowerPoint files. Save this one as a PDF first.";
    case "notready":
      return "Open Printio once, then share again.";
    case "empty":
      return "That file is empty. Share a different file.";
    case "many":
      return "Printio prints one file at a time. Share just one.";
    case "nofile":
      // Chrome 153+ dropped shared files for icons installed before the late-October 2026 fix (crbug.com/561685220): the
      // fix is in the installed icon, so a reinstall is the cure.
      return "Your phone opened Printio but did not send the file. Remove Printio from your phone, install it again from Chrome, then share again. For now, choose the file below.";
    case "storage":
      return "Your browser would not hold the file. Choose it with the button below instead.";
    default:
      return null;
  }
}
