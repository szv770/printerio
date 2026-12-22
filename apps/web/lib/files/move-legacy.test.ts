import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createFileStore } from "./store";
import { moveLegacyBucket, type LegacySource } from "./move-legacy";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "move-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** A fake Supabase bucket over a flat map of key -> size. */
function fakeSource(files: Record<string, number>, failDownload: string[] = []) {
  const removed: string[] = [];
  const src: LegacySource = {
    async list(folder) {
      const prefix = folder ? `${folder}/` : "";
      const names = new Map<string, boolean>();
      for (const key of Object.keys(files)) {
        if (removed.includes(key) || !key.startsWith(prefix)) continue;
        const rest = key.slice(prefix.length);
        const slash = rest.indexOf("/");
        names.set(slash === -1 ? rest : rest.slice(0, slash), slash !== -1);
      }
      return { data: [...names].map(([name, isFolder]) => ({ name, id: isFolder ? null : name })), error: null };
    },
    async download(key) {
      if (failDownload.includes(key)) return { data: null, error: { message: "boom" } };
      return { data: new Blob([new Uint8Array(files[key]!)]), error: null };
    },
    async remove(keys) {
      removed.push(...keys);
      return { error: null };
    },
  };
  return { src, removed };
}

describe("moveLegacyBucket", () => {
  it("copies job files to disk before removing them, deletes stale staged uploads, and keeps failures in Supabase", async () => {
    const store = createFileStore({ roots: [dir], reserveBytes: 0, legacy: () => null });
    const { src, removed } = fakeSource(
      { "org/o/jobs/j1/original.pdf": 5, "org/o/jobs/j1/derived.pdf": 6, "org/o/jobs/j2/original.pdf": 7, "gateway-intake/u/a.pdf": 3 },
      ["org/o/jobs/j2/original.pdf"],
    );
    const r = await moveLegacyBucket(src, store, "print-jobs", 100);
    expect(r).toMatchObject({ moved: 2, deleted: 1, failed: ["org/o/jobs/j2/original.pdf"], truncated: false });
    expect(await store.bucket("print-jobs").size("org/o/jobs/j1/derived.pdf")).toBe(6);
    expect(removed).not.toContain("org/o/jobs/j2/original.pdf");
  });

  it("does a bounded batch and stops at the time budget", async () => {
    const store = createFileStore({ roots: [dir], reserveBytes: 0, legacy: () => null });
    const { src } = fakeSource({ "org/o/a.font": 1, "org/o/b.font": 1, "org/o/c.font": 1 });
    expect(await moveLegacyBucket(src, store, "org-fonts", 2)).toMatchObject({ moved: 2, truncated: true });
    const fresh = fakeSource({ "org/p/a.font": 1, "org/p/b.font": 1, "org/p/c.font": 1 });
    let t = 0;
    expect(await moveLegacyBucket(fresh.src, store, "org-fonts", 10, 1, () => t++)).toMatchObject({ moved: 1, truncated: true });
  });
});
