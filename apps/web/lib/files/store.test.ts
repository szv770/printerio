import { mkdtemp, readdir, rm } from "node:fs/promises";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createFileStore } from "./store";
import { diskPath, fileRoots, isSafeKey } from "./paths";
import { signFileToken, verifyFileToken } from "./tokens";

const ENV = { SUPABASE_SERVICE_ROLE_KEY: "test-service-key" } as unknown as NodeJS.ProcessEnv;
let a: string;
let b: string;

beforeEach(async () => {
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
  a = await mkdtemp(path.join(tmpdir(), "files-a-"));
  b = await mkdtemp(path.join(tmpdir(), "files-b-"));
});
afterEach(async () => {
  await rm(a, { recursive: true, force: true });
  await rm(b, { recursive: true, force: true });
});

const KEY = "org/o1/jobs/j1/original.pdf";
const bytes = (n: number) => new Uint8Array(n).fill(7);

describe("keys", () => {
  it("accepts storage keys and refuses anything that could leave the bucket folder", () => {
    expect(isSafeKey(KEY)).toBe(true);
    expect(isSafeKey("gateway-intake/u/5f0c0c2e-1111-4222-8333-444455556666.pdf")).toBe(true);
    for (const bad of ["../x.pdf", "org/../../etc", "/abs.pdf", "a//b", "a\\b.pdf", "C:/x", ".hidden", "a/.x", "x.pdf.part", "", "a/b\u0000"]) {
      expect(isSafeKey(bad), bad).toBe(false);
    }
    expect(() => diskPath(a, "print-jobs", "../x")).toThrow();
  });

  it("reads several roots from PRINTIO_FILES_DIRS (; or newline), with a Windows default", () => {
    expect(fileRoots({ PRINTIO_FILES_DIRS: `${a};${b}` } as unknown as NodeJS.ProcessEnv)).toEqual([a, b]);
    expect(fileRoots({ ProgramData: "C:\\ProgramData" } as unknown as NodeJS.ProcessEnv, "win32")[0]).toMatch(/Printio[\\/]files$/);
  });
});

describe("file store", () => {
  it("writes, reads, sizes, lists and removes a file", async () => {
    const s = createFileStore({ roots: [a], reserveBytes: 0, publicOrigin: "https://x.test" }).bucket("print-jobs");
    expect((await s.upload(KEY, bytes(10))).error).toBeNull();
    expect((await s.upload(KEY, bytes(10))).error?.code).toBe("exists");
    expect((await s.upload(KEY, bytes(12), { upsert: true })).error).toBeNull();
    expect(await s.size(KEY)).toBe(12);
    expect((await s.download(KEY)).data?.size).toBe(12);
    const listed = await s.list("org/o1/jobs/j1");
    expect(listed.data?.map((e) => [e.name, e.metadata?.size])).toEqual([["original.pdf", 12]]);
    expect((await s.list("org/o1/jobs")).data?.[0]).toMatchObject({ name: "j1", id: null });
    await s.remove([KEY]);
    expect(await s.size(KEY)).toBeNull();
    expect((await s.download(KEY)).error?.code).toBe("not_found");
  });

  it("puts a new file on the next drive when the first is nearly full, and finds it there", async () => {
    const free = (dir: string) => Promise.resolve(dir === a ? 100 : 1_000_000);
    const store = createFileStore({ roots: [a, b], reserveBytes: 50, freeBytes: free });
    const s = store.bucket("print-jobs");
    expect((await s.upload(KEY, bytes(80))).error).toBeNull();
    expect(await readdir(path.join(b, "print-jobs", "org", "o1", "jobs", "j1"))).toEqual(["original.pdf"]);
    expect(await s.size(KEY)).toBe(80);
  });

  it("refuses with a plain disk-full error when no drive has room beyond the reserve", async () => {
    const s = createFileStore({ roots: [a], reserveBytes: 1000, freeBytes: () => Promise.resolve(500) }).bucket("print-jobs");
    const r = await s.upload(KEY, bytes(10));
    expect(r.error?.code).toBe("disk_full");
    expect(r.error?.message).toMatch(/disk is full/);
  });

  it("disk-full backup plan: a print-only file or a temporary upload may use the reserve, never the floor", async () => {
    const free = () => Promise.resolve(500);
    const s = createFileStore({ roots: [a], reserveBytes: 1000, floorBytes: 100, freeBytes: free }).bucket("print-jobs");
    expect((await s.upload(KEY, bytes(10))).error?.code).toBe("disk_full");
    expect(await s.upload(KEY, bytes(10), { reserveFallback: true })).toMatchObject({ data: { inReserve: true }, error: null });
    expect((await s.upload("org/o1/jobs/j2/original.pdf", bytes(450), { reserveFallback: true })).error?.code).toBe("disk_full");
    expect((await s.upload("gateway-intake/u/x.pdf", bytes(10))).error).toBeNull();
    expect(await s.appendChunk("gateway-intake/u/y.pdf", 10, 0, bytes(10))).toMatchObject({ ok: true, done: true });
  });

  it("falls back to the old Supabase copy for reads, and removes from both", async () => {
    const legacy = { download: vi.fn(async () => ({ data: new Blob([bytes(5)]), error: null })), remove: vi.fn(async () => ({ error: null })) };
    const s = createFileStore({ roots: [a], reserveBytes: 0, legacy: () => legacy }).bucket("print-jobs");
    expect((await s.download(KEY)).data?.size).toBe(5);
    await s.remove([KEY]);
    expect(legacy.remove).toHaveBeenCalledWith([KEY]);
  });

  it("signs a download link that names exactly one file and expires", async () => {
    const now = 1_700_000_000_000;
    const s = createFileStore({ roots: [a], reserveBytes: 0, publicOrigin: "https://beta.example", now: () => now }).bucket("print-jobs");
    await s.upload(KEY, bytes(3));
    expect((await s.createSignedUrl(KEY, 60)).data?.signedUrl).toMatch(/^\/api\/files\//); // same-site for browsers
    const { data } = await s.createSignedUrl(KEY, 60, { download: "Report.pdf", absolute: true }); // the agent's link
    expect(data?.signedUrl).toMatch(/^https:\/\/beta\.example\/api\/files\//);
    const token = data!.signedUrl.split("/").pop()!;
    expect(verifyFileToken(token, now, ENV)).toMatchObject({ t: "d", b: "print-jobs", k: KEY, dl: "Report.pdf" });
    expect(verifyFileToken(token, now + 61_000, ENV)).toBeNull();
    const [body, mac] = token.split(".");
    expect(verifyFileToken(`${body}x.${mac}`, now, ENV)).toBeNull();
    expect(verifyFileToken(signFileToken({ t: "d", b: "print-jobs", k: "../etc", exp: 9e9 }, ENV), now, ENV)).toBeNull();
    expect((await s.createSignedUrl("org/none.pdf", 60)).error?.code).toBe("not_found");
  });
});

describe("chunked upload", () => {
  it("appends in order, resumes from the stored offset, refuses gaps and overruns, and finishes atomically", async () => {
    const s = createFileStore({ roots: [a], reserveBytes: 0 }).bucket("print-jobs");
    const key = "gateway-intake/u1/5f0c0c2e-1111-4222-8333-444455556666.pdf";
    expect(await s.uploadOffset(key, 10)).toBe(0);
    expect(await s.appendChunk(key, 10, 0, bytes(4))).toEqual({ ok: true, offset: 4, done: false });
    expect(await s.size(key)).toBeNull(); // not visible until complete
    expect(await s.appendChunk(key, 10, 0, bytes(4))).toEqual({ ok: false, reason: "mismatch", offset: 4 });
    expect(await s.appendChunk(key, 10, 4, bytes(7))).toEqual({ ok: false, reason: "too_big", offset: 4 });
    expect(await s.uploadOffset(key, 10)).toBe(4);
    expect(await s.appendChunk(key, 10, 4, bytes(6))).toEqual({ ok: true, offset: 10, done: true });
    expect(await s.size(key)).toBe(10);
    expect(await s.appendChunk(key, 10, 10, bytes(1))).toEqual({ ok: true, offset: 10, done: true });
  });

  const locked = () => Object.assign(new Error("locked"), { code: "EPERM" });

  it("waits out a virus scanner holding the finished file", async () => {
    let refusals = 2;
    const rename = (async (from: string, to: string) => {
      if (refusals-- > 0) throw locked();
      await fs.rename(from, to);
    }) as unknown as typeof fs.rename;
    const s = createFileStore({ roots: [a], reserveBytes: 0, rename }).bucket("print-jobs");
    const key = "gateway-intake/u1/locked-a.pdf";
    expect(await s.appendChunk(key, 4, 0, bytes(4))).toEqual({ ok: true, offset: 4, done: true });
    expect(await s.size(key)).toBe(4);
  });

  it("never says an upload is complete while the finished file could not be put in place", async () => {
    let isLocked = true;
    const rename = (async (from: string, to: string) => {
      if (isLocked) throw locked();
      await fs.rename(from, to);
    }) as unknown as typeof fs.rename;
    const s = createFileStore({ roots: [a], reserveBytes: 0, rename }).bucket("print-jobs");
    const key = "gateway-intake/u1/locked-b.pdf";
    expect(await s.appendChunk(key, 4, 0, bytes(4))).toMatchObject({ ok: false, reason: "io", code: "EPERM" });
    expect(await s.uploadOffset(key, 4)).toBe(3);
    isLocked = false;
    expect(await s.uploadOffset(key, 4)).toBe(4);
    expect(await s.size(key)).toBe(4);
  }, 20_000);
});
