/**
 * Where the print server keeps files on its own disk (owner, 2026-12-17: "full move to the PC disk", for this server and
 * every future school's server). Pure helpers, no I/O, so they are easy to test.
 *
 * Layout: <root>/<bucket>/<key>. The bucket and key are the same strings Supabase Storage used (e.g. bucket "print-jobs",
 * key "org/<orgId>/jobs/<jobId>/original.pdf"), so the paths stored in the database do not change.
 *
 * Roots: PRINTIO_FILES_DIRS, a list separated by ";" or a newline (never ":", which Windows paths contain). The first root is the main one; extra roots (a second or third drive) are used when the earlier
 * ones are nearly full. Default: <ProgramData>\Printio\files on Windows, ./.printio-files elsewhere (dev and CI).
 */
import path from "node:path";

export const FILE_BUCKETS = ["print-jobs", "org-fonts"] as const;
export type FileBucketName = (typeof FILE_BUCKETS)[number];

export function isFileBucket(value: unknown): value is FileBucketName {
  return typeof value === "string" && (FILE_BUCKETS as readonly string[]).includes(value);
}

/** The roots, in order. Never empty. */
export function fileRoots(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string[] {
  const listed = (env.PRINTIO_FILES_DIRS ?? "")
    .split(/[;\n]/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (listed.length > 0) return listed.map((p) => path.resolve(p));
  if (platform === "win32") return [path.join(env.ProgramData ?? env.PROGRAMDATA ?? "C:\\ProgramData", "Printio", "files")];
  return [path.resolve(".printio-files")];
}

const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;

/**
 * A storage key is only ever a relative path of plain segments: letters, digits, dot, dash, underscore; no "..", no empty
 * or hidden segments, no backslash, no drive letter. Everything that reaches the disk goes through this, so a key taken
 * from the database or a token can never point outside the bucket folder.
 */
export function isSafeKey(key: unknown): key is string {
  if (typeof key !== "string" || key.length === 0 || key.length > 500) return false;
  const parts = key.split("/");
  return parts.every((p) => SEGMENT.test(p) && p !== "." && p !== ".." && !p.endsWith(".part"));
}

/** The absolute path of a key under one root. Throws on an unsafe bucket or key (a programming error, never user text). */
export function diskPath(root: string, bucket: FileBucketName, key: string): string {
  if (!isFileBucket(bucket)) throw new Error("Unknown file bucket.");
  if (!isSafeKey(key)) throw new Error("Unsafe file key.");
  const base = path.resolve(root, bucket);
  const full = path.resolve(base, ...key.split("/"));
  if (!full.startsWith(base + path.sep)) throw new Error("Unsafe file key.");
  return full;
}

/** A folder prefix for listing ("gateway-intake/<uid>"), same rules as a key. */
export function isSafeFolder(folder: unknown): folder is string {
  return folder === "" || isSafeKey(folder);
}

export function contentTypeFor(key: string): string {
  const ext = key.slice(key.lastIndexOf(".") + 1).toLowerCase();
  if (ext === "pdf") return "application/pdf";
  return "application/octet-stream";
}
