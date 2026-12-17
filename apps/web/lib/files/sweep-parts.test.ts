import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PART_MAX_AGE_MS, sweepAbandonedParts } from "./sweep-parts";

const NOW = new Date("2026-12-17T03:00:00Z");
const OLD = new Date(NOW.getTime() - PART_MAX_AGE_MS - 60_000);
const YOUNG = new Date(NOW.getTime() - 60 * 60_000);

let root: string;
const at = (...parts: string[]) => path.join(root, ...parts);
async function put(rel: string, when: Date, body = "abc") {
  const p = at(...rel.split("/"));
  await mkdir(path.dirname(p), { recursive: true });
  await writeFile(p, body);
  await utimes(p, when, when);
  return p;
}

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "printio-parts-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("sweepAbandonedParts", () => {
  it("deletes .part files older than 24 h in both buckets, keeps young ones and finished files", async () => {
    const chunked = await put("print-jobs/uploads/u1/abc.pdf.part", OLD, "12345");
    const oneShot = await put("org-fonts/org/o1/f.font.1234.part", OLD);
    const young = await put("print-jobs/uploads/u2/abc.pdf.part", YOUNG);
    const done = await put("print-jobs/org/o1/jobs/j1/original.pdf", OLD);
    const r = await sweepAbandonedParts([root], { now: NOW });
    expect(r).toMatchObject({ partsDeleted: 2, truncated: false });
    expect(r.bytesFreed).toBe(5 + 3);
    expect(existsSync(chunked)).toBe(false);
    expect(existsSync(oneShot)).toBe(false);
    expect(existsSync(young)).toBe(true);
    expect(existsSync(done)).toBe(true);
  });

  it("never touches anything outside <root>/<bucket>", async () => {
    const outside = await put("other-folder/x.part", OLD);
    const atRoot = await put("x.part", OLD);
    await sweepAbandonedParts([root], { now: NOW });
    expect(existsSync(outside)).toBe(true);
    expect(existsSync(atRoot)).toBe(true);
  });

  it("does not follow a symbolic link out of the bucket", async () => {
    const elsewhere = await mkdtemp(path.join(os.tmpdir(), "printio-elsewhere-"));
    try {
      const target = path.join(elsewhere, "victim.part");
      await writeFile(target, "x");
      await utimes(target, OLD, OLD);
      await mkdir(at("print-jobs"), { recursive: true });
      try {
        await symlink(elsewhere, at("print-jobs", "link"), "dir");
      } catch {
        return; // no symlink permission on this machine (Windows without developer mode): nothing to prove
      }
      await sweepAbandonedParts([root], { now: NOW });
      expect(existsSync(target)).toBe(true);
    } finally {
      await rm(elsewhere, { recursive: true, force: true });
    }
  });

  it("respects the per-run cap and says it stopped early; a missing root is fine", async () => {
    for (let i = 0; i < 5; i++) await put(`print-jobs/uploads/u${i}/a.pdf.part`, OLD);
    const r = await sweepAbandonedParts([root, at("does-not-exist")], { now: NOW, maxDeletes: 2 });
    expect(r.partsDeleted).toBe(2);
    expect(r.truncated).toBe(true);
  });
});
