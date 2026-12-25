import "server-only";
import { constants as fsc } from "node:fs";
import { mkdir, open, readdir, readFile, rename, rm, stat, statfs, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { contentTypeFor, diskPath, fileRoots, isSafeFolder, isSafeKey, type FileBucketName } from "@/lib/files/paths";
import { nowSeconds, signFileToken } from "@/lib/files/tokens";
import { createServiceRoleClient } from "@/lib/supabase/service-role";

/**
 * The print server's own file store (owner, 2026-12-17): every upload, print-ready PDF, conversion and font lives on the
 * server's disk, not in Supabase Storage. Shaped like the Supabase bucket API it replaces (upload / download / remove /
 * list / createSignedUrl, `{ data, error }` results), so call sites change only `storage.from(BUCKET)` -> `fileBucket(BUCKET)`.
 *
 * Several roots (drives) are supported: reads look in every root; a new file goes to the first root with room for it plus
 * the reserve (PRINTIO_FILES_RESERVE_MB, default 1024), so the disk Windows runs on never fills up. Writes go to a temp
 * file and are renamed into place, so a half-written file is never read.
 *
 * Old files written to Supabase Storage before the move are still READ from there when they are not on disk (legacy
 * fallback) and removed from both places, until the one-time move empties Supabase (lib/files/move-legacy.ts).
 */

export type StoreError = { message: string; code?: "not_found" | "exists" | "disk_full" | "bad_key" | "io" };
export type Result<T> = { data: T; error: null } | { data: null; error: StoreError };

export type ListedEntry = {
  name: string;
  /** null for a folder, like Supabase's list(). */
  id: string | null;
  metadata: { size: number; mimetype: string } | null;
  created_at: string | null;
  updated_at: string | null;
};

/** The Supabase Storage calls the fallback needs. Injected so tests never touch the network. */
export interface LegacyBucket {
  download(key: string): Promise<{ data: Blob | null; error: { message: string } | null }>;
  remove(keys: string[]): Promise<{ error: { message: string } | null }>;
}

export interface FileStoreOptions {
  roots?: string[];
  reserveBytes?: number;
  /** Free space never used even for a print-only file (default 100 MB, PRINTIO_FILES_FLOOR_MB). */
  floorBytes?: number;
  /** Free bytes on the drive holding `dir`. Overridable in tests. */
  freeBytes?(dir: string): Promise<number>;
  legacy?(bucket: FileBucketName): LegacyBucket | null;
  /** Absolute origin for signed links (the agent needs one); defaults to NEXT_PUBLIC_APP_URL. */
  publicOrigin?: string | null;
  now?(): number;
  /** Overridable in tests (a locked file on Windows). */
  rename?: typeof rename;
}

export const DISK_FULL_MESSAGE = "The print server's disk is full, so Printio cannot save this file. Ask your Printio admin to free up space.";
const NOT_FOUND: StoreError = { message: "Object not found", code: "not_found" };
const DEFAULT_RESERVE_MB = 1024;
/** The emergency floor (owner, 2026-12-17): when only the reserve is left, a job may still use it to PRINT (the file is
 *  deleted right after it is sent), but never below this much free space. */
const DEFAULT_FLOOR_MB = 100;
/** Staged uploads are temporary (swept after a day), so they may use the reserve too: printing must not stop. */
const isTemporaryKey = (key: string) => key.startsWith("gateway-intake/");

type Body = Uint8Array | ArrayBuffer | Blob;

async function toBuffer(body: Body): Promise<Buffer> {
  if (body instanceof Uint8Array) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  return Buffer.from(await body.arrayBuffer());
}

async function exists(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isFile();
  } catch {
    return false;
  }
}

const RENAME_WAITS_MS = [50, 100, 200, 400, 800, 1500];
const errorCode = (err: unknown) => (err as NodeJS.ErrnoException | null)?.code;

/** On Windows a virus scanner may hold a just-written file for a moment, and the rename is refused: try again. */
async function renameWithRetry(from: string, to: string, doRename: typeof rename): Promise<void> {
  for (let i = 0; ; i++) {
    try {
      return await doRename(from, to);
    } catch (err) {
      if (!["EPERM", "EACCES", "EBUSY"].includes(errorCode(err) ?? "") || i >= RENAME_WAITS_MS.length) throw err;
      await new Promise((r) => setTimeout(r, RENAME_WAITS_MS[i]));
    }
  }
}

async function defaultFreeBytes(dir: string): Promise<number> {
  // statfs needs an existing path: walk up to the nearest folder that exists (the drive root at worst).
  let probe = dir;
  for (;;) {
    try {
      const s = await statfs(probe);
      return Number(s.bavail) * Number(s.bsize);
    } catch {
      const up = path.dirname(probe);
      if (up === probe) return Number.POSITIVE_INFINITY;
      probe = up;
    }
  }
}

function floorFromEnv(): number {
  const mb = Number(process.env.PRINTIO_FILES_FLOOR_MB);
  return (Number.isFinite(mb) && mb >= 0 ? mb : DEFAULT_FLOOR_MB) * 1024 * 1024;
}

export function reserveFromEnv(): number {
  const mb = Number(process.env.PRINTIO_FILES_RESERVE_MB);
  return (Number.isFinite(mb) && mb >= 0 ? mb : DEFAULT_RESERVE_MB) * 1024 * 1024;
}

export function createFileStore(opts: FileStoreOptions = {}) {
  const roots = opts.roots ?? fileRoots();
  const reserve = opts.reserveBytes ?? reserveFromEnv();
  const floor = Math.min(reserve, opts.floorBytes ?? floorFromEnv());
  const freeBytes = opts.freeBytes ?? defaultFreeBytes;
  const now = opts.now ?? Date.now;
  const moveIntoPlace = (from: string, to: string) => renameWithRetry(from, to, opts.rename ?? rename);
  const origin = (opts.publicOrigin === undefined ? process.env.NEXT_PUBLIC_APP_URL : opts.publicOrigin)?.replace(/\/+$/, "") ?? "";

  /** The disk path of an existing key, searching every root, or null. */
  async function locate(bucket: FileBucketName, key: string): Promise<string | null> {
    for (const root of roots) {
      const p = diskPath(root, bucket, key);
      if (await exists(p)) return p;
    }
    return null;
  }

  /** The root a new file of `size` bytes should go to, or null when every drive is too full. With `useReserve` the file
   *  may eat into the reserve down to the floor (print-only files, temporary uploads). */
  async function rootFor(size: number, useReserve = false): Promise<string | null> {
    const keep = useReserve ? floor : reserve;
    for (const root of roots) {
      if ((await freeBytes(root)) - keep >= size) return root;
    }
    return null;
  }

  async function uploadOffset(bucket: FileBucketName, key: string, size: number): Promise<number> {
    if (await locate(bucket, key)) return size;
    for (const root of roots) {
      const target = diskPath(root, bucket, key);
      let received: number;
      try {
        received = (await stat(`${target}.part`)).size;
      } catch {
        continue; // not in this root
      }
      if (received < size) return received;
      // Every byte is here but the last rename failed. Finish it now; if it still cannot be done, ask for the last byte
      // again, so the upload is never called complete while the file is not in place.
      try {
        await moveIntoPlace(`${target}.part`, target);
        return size;
      } catch {
        return (await exists(target)) ? size : size - 1;
      }
    }
    return 0;
  }

  function bucket(name: FileBucketName) {
    const legacy = opts.legacy?.(name) ?? null;

    return {
      /**
       * `reserveFallback`: when the disk is down to its reserve, still save the file into the reserve and answer
       * `inReserve: true`, so the caller can print it and delete it right after (the disk-full backup plan).
       */
      async upload(key: string, body: Body, options: { upsert?: boolean; contentType?: string; reserveFallback?: boolean } = {}): Promise<Result<{ path: string; inReserve: boolean }>> {
        if (!isSafeKey(key)) return { data: null, error: { message: "Invalid file name.", code: "bad_key" } };
        try {
          const bytes = await toBuffer(body);
          const existing = await locate(name, key);
          if (existing && !options.upsert) return { data: null, error: { message: "The resource already exists", code: "exists" } };
          let inReserve = false;
          let root = existing ? roots.find((r) => existing.startsWith(path.resolve(r, name) + path.sep))! : await rootFor(bytes.length, isTemporaryKey(key));
          if (!root && (options.reserveFallback || isTemporaryKey(key))) {
            root = await rootFor(bytes.length, true);
            inReserve = !!root;
          }
          if (!root) return { data: null, error: { message: DISK_FULL_MESSAGE, code: "disk_full" } };
          const target = diskPath(root, name, key);
          await mkdir(path.dirname(target), { recursive: true });
          const tmp = `${target}.${randomUUID()}.part`;
          await writeFile(tmp, bytes, { flag: "wx" });
          await moveIntoPlace(tmp, target);
          return { data: { path: key, inReserve }, error: null };
        } catch (err) {
          return { data: null, error: { message: `Could not save the file (${(err as Error).message}).`, code: "io" } };
        }
      },

      async download(key: string): Promise<Result<Blob>> {
        if (!isSafeKey(key)) return { data: null, error: NOT_FOUND };
        const p = await locate(name, key);
        if (p) {
          try {
            return { data: new Blob([await readFile(p)], { type: contentTypeFor(key) }), error: null };
          } catch (err) {
            return { data: null, error: { message: (err as Error).message, code: "io" } };
          }
        }
        if (legacy) {
          const { data, error } = await legacy.download(key);
          if (data && !error) return { data, error: null };
        }
        return { data: null, error: NOT_FOUND };
      },

      /** Size in bytes of a stored file, or null when it is not on disk. */
      async size(key: string): Promise<number | null> {
        if (!isSafeKey(key)) return null;
        const p = await locate(name, key);
        return p ? (await stat(p)).size : null;
      },

      async remove(keys: string[]): Promise<Result<{ name: string }[]>> {
        const removed: { name: string }[] = [];
        for (const key of keys) {
          if (!isSafeKey(key)) continue;
          for (const root of roots) {
            const p = diskPath(root, name, key);
            if (await exists(p)) {
              await rm(p, { force: true });
              removed.push({ name: key });
            }
          }
        }
        // Old files may still be in Supabase Storage: best effort, never fails the caller.
        const safe = keys.filter((k) => isSafeKey(k));
        if (legacy && safe.length > 0) await legacy.remove(safe).catch(() => undefined);
        return { data: removed, error: null };
      },

      /** One folder level, merged across roots (files and sub-folders), like Supabase's list(). */
      async list(folder: string, options: { search?: string; limit?: number } = {}): Promise<Result<ListedEntry[]>> {
        if (!isSafeFolder(folder)) return { data: [], error: null };
        const seen = new Map<string, ListedEntry>();
        for (const root of roots) {
          const dir = folder ? diskPath(root, name, folder) : path.resolve(root, name);
          let entries;
          try {
            entries = await readdir(dir, { withFileTypes: true });
          } catch {
            continue;
          }
          for (const e of entries) {
            if (e.name.endsWith(".part") || seen.has(e.name)) continue;
            if (options.search && !e.name.includes(options.search)) continue;
            if (e.isDirectory()) {
              seen.set(e.name, { name: e.name, id: null, metadata: null, created_at: null, updated_at: null });
            } else if (e.isFile()) {
              const s = await stat(path.join(dir, e.name));
              seen.set(e.name, {
                name: e.name,
                id: e.name,
                metadata: { size: s.size, mimetype: contentTypeFor(e.name) },
                created_at: s.birthtime.toISOString(),
                updated_at: s.mtime.toISOString(),
              });
            }
          }
        }
        const data = [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
        return { data: options.limit ? data.slice(0, options.limit) : data, error: null };
      },

      /**
       * A link served by app/api/files/[token] (no Supabase). Relative by default, so the browser always fetches it from the
       * same site it is on (no cross-site blocking whatever address the member used); `absolute` adds NEXT_PUBLIC_APP_URL,
       * for the print agent. `download` names the saved file (attachment).
       */
      async createSignedUrl(key: string, expiresInSeconds: number, options: { download?: string | boolean; absolute?: boolean } = {}): Promise<Result<{ signedUrl: string }>> {
        if (!isSafeKey(key)) return { data: null, error: NOT_FOUND };
        if (!(await locate(name, key)) && !legacy) return { data: null, error: NOT_FOUND };
        const dl = options.download === true ? key.slice(key.lastIndexOf("/") + 1) : typeof options.download === "string" ? options.download : undefined;
        const token = signFileToken({ t: "d", b: name, k: key, exp: nowSeconds(now()) + Math.max(1, Math.floor(expiresInSeconds)), ...(dl ? { dl } : {}) });
        return { data: { signedUrl: `${options.absolute ? origin : ""}/api/files/${token}` }, error: null };
      },

      /** An upload slot for the chunked uploader (app/api/uploads/[token]). */
      createSignedUploadToken(key: string, size: number, expiresInSeconds = 3600): Result<{ path: string; token: string }> {
        if (!isSafeKey(key)) return { data: null, error: { message: "Invalid file name.", code: "bad_key" } };
        const token = signFileToken({ t: "u", b: name, k: key, size, exp: nowSeconds(now()) + expiresInSeconds });
        return { data: { path: key, token }, error: null };
      },

      /** Bytes received so far for a chunked upload (size when finished), 0 before the first chunk. */
      uploadOffset: (key: string, size: number) => uploadOffset(name, key, size),

      /**
       * Appends one chunk at `offset`. The offset must equal the bytes already received (a resend of an old chunk, or a gap,
       * gets `mismatch` with the real offset so the browser resumes from there). The finished file is renamed into place.
       */
      async appendChunk(key: string, size: number, offset: number, chunk: Uint8Array): Promise<{ ok: true; offset: number; done: boolean } | { ok: false; reason: "mismatch" | "too_big" | "disk_full" | "io"; offset: number; code?: string }> {
        const current = await uploadOffset(name, key, size);
        if (current === size) return { ok: true, offset: size, done: true };
        if (offset !== current) return { ok: false, reason: "mismatch", offset: current };
        if (offset + chunk.byteLength > size) return { ok: false, reason: "too_big", offset: current };
        let partPath: string | null = null;
        for (const root of roots) {
          const p = `${diskPath(root, name, key)}.part`;
          if (await exists(p)) partPath = p;
        }
        try {
          if (!partPath) {
            const root = await rootFor(size, isTemporaryKey(key));
            if (!root) return { ok: false, reason: "disk_full", offset: current };
            partPath = `${diskPath(root, name, key)}.part`;
            await mkdir(path.dirname(partPath), { recursive: true });
          }
          const fh = await open(partPath, fsc.O_WRONLY | fsc.O_CREAT);
          try {
            await fh.write(chunk, 0, chunk.byteLength, offset);
          } finally {
            await fh.close();
          }
          const after = offset + chunk.byteLength;
          if (after === size) {
            await moveIntoPlace(partPath, partPath.slice(0, -".part".length));
            return { ok: true, offset: size, done: true };
          }
          return { ok: true, offset: after, done: false };
        } catch (err) {
          return { ok: false, reason: "io", offset: current, code: errorCode(err) };
        }
      },

      /** The absolute disk path of a stored file (for streaming responses), or null. */
      locate(key: string): Promise<string | null> {
        return isSafeKey(key) ? locate(name, key) : Promise.resolve(null);
      },
    };
  }

  return { roots, bucket, freeBytes: (root: string) => freeBytes(root), reserveBytes: reserve };
}

export type FileStore = ReturnType<typeof createFileStore>;
export type FileBucket = ReturnType<FileStore["bucket"]>;

let shared: FileStore | null = null;

/** The server's store: disk roots from the environment, with the Supabase Storage fallback for old files. */
export function fileStore(): FileStore {
  return (shared ??= createFileStore({
    legacy: (bucket) => {
      if (process.env.PRINTIO_FILES_LEGACY === "off") return null;
      // The client is only created when an old file is actually looked up.
      return createServiceRoleClient().storage.from(bucket);
    },
  }));
}

export function fileBucket(name: FileBucketName): FileBucket {
  return fileStore().bucket(name);
}

/** Tests only. */
export function resetFileStoreForTests(): void {
  shared = null;
}
