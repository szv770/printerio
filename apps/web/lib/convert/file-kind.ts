/**
 * What kind of file a member picked, and so how it becomes a PDF before the normal print flow (docs/PLAN-2026-12-08.md section 3).
 * Pure: shared by the print form, the share target and the conversion actions.
 *
 * - pdf: as before.
 * - image: JPG, PNG, WebP (the browser decodes them) and HEIC/HEIF (iPhone photos; decoded natively by Safari, elsewhere by
 *   heic-to in the browser). Laid out on a page in the browser (lib/convert/image-to-pdf.ts).
 * - text: plain .txt, set on Letter pages in the browser (lib/convert/text-to-pdf.ts).
 * - office: Word, Excel, PowerPoint and OpenDocument files, converted by the school's print agent with LibreOffice
 *   (lib/convert/conversions.ts, apps/agent/src/convert-worker.ts).
 */

export type FileKind = "pdf" | "image" | "text" | "office";

export const IMAGE_EXTENSIONS = ["jpg", "jpeg", "png", "webp", "heic", "heif"] as const;
export const OFFICE_EXTENSIONS = ["docx", "doc", "xlsx", "xls", "pptx", "ppt", "odt", "ods", "odp", "rtf"] as const;
export type OfficeExtension = (typeof OFFICE_EXTENSIONS)[number];

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "image/heic-sequence", "image/heif-sequence"]);
const OFFICE_TYPES: Record<string, OfficeExtension> = {
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "application/vnd.ms-powerpoint": "ppt",
  "application/vnd.oasis.opendocument.text": "odt",
  "application/vnd.oasis.opendocument.spreadsheet": "ods",
  "application/vnd.oasis.opendocument.presentation": "odp",
  "application/rtf": "rtf",
  "text/rtf": "rtf",
};

/** The `accept` list of the print page's file picker (and the share target's): every type a member can print. */
export const PRINTABLE_ACCEPT = [
  "application/pdf",
  ".pdf",
  ...[...IMAGE_TYPES].filter((t) => !t.endsWith("-sequence")),
  ...IMAGE_EXTENSIONS.map((e) => `.${e}`),
  "text/plain",
  ".txt",
  ...Object.keys(OFFICE_TYPES),
  ...OFFICE_EXTENSIONS.map((e) => `.${e}`),
];

export function extensionOf(name: string): string {
  const m = /\.([A-Za-z0-9]{1,5})$/.exec(String(name || ""));
  return m ? m[1]!.toLowerCase() : "";
}

/** The kind by name first, then by MIME type (Android often sends "" or application/octet-stream). Null: not printable. */
export function fileKind(file: { name: string; type: string }): FileKind | null {
  const ext = extensionOf(file.name);
  const type = String(file.type || "").toLowerCase();
  if (ext === "pdf" || type === "application/pdf") return "pdf";
  if ((IMAGE_EXTENSIONS as readonly string[]).includes(ext) || IMAGE_TYPES.has(type)) return "image";
  if (ext === "txt" || (type === "text/plain" && ext === "")) return "text";
  if ((OFFICE_EXTENSIONS as readonly string[]).includes(ext) || type in OFFICE_TYPES) return "office";
  // A nameless, typeless file (some Files apps): treat as PDF; the %PDF- header check then decides.
  if (type === "" && ext === "") return "pdf";
  return null;
}

/** The office extension to hand LibreOffice (it picks its import filter from it). */
export function officeExtensionOf(file: { name: string; type: string }): OfficeExtension | null {
  const ext = extensionOf(file.name);
  if ((OFFICE_EXTENSIONS as readonly string[]).includes(ext)) return ext as OfficeExtension;
  return OFFICE_TYPES[String(file.type || "").toLowerCase()] ?? null;
}

export function isHeic(file: { name: string; type: string }): boolean {
  const ext = extensionOf(file.name);
  return ext === "heic" || ext === "heif" || /^image\/hei[cf]/.test(String(file.type || "").toLowerCase());
}

/** "Holiday.HEIC" -> "Holiday.pdf": the name the converted file is printed under. */
export function pdfNameFor(name: string): string {
  const base = String(name || "").replace(/\.[A-Za-z0-9]{1,5}$/, "").trim();
  return `${base || "document"}.pdf`;
}

export const UNSUPPORTED_FILE_MESSAGE =
  "Printio prints PDFs, pictures (JPG, PNG, HEIC, WebP), text files, and Word, Excel and PowerPoint files. Save this file as one of those first.";

export const OFFICE_NOT_INSTALLED_MESSAGE =
  "Word, Excel and PowerPoint files need the print server's converter, which is not installed yet - save the file as PDF for now.";
