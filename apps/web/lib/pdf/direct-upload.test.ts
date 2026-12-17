import { describe, expect, it, vi } from "vitest";
import { stageLargeFile, UPLOAD_DISK_FULL, UPLOAD_EXPIRED, UPLOAD_NETWORK_FAILED, UPLOAD_REFUSED } from "./direct-upload";
import type { ChunkUploadResult } from "@/lib/files/upload-protocol";

const file = new File([new Uint8Array(10)], "big.pdf", { type: "application/pdf" });
const slot = async () => ({ ok: true as const, path: "gateway-intake/u/x.pdf", token: "t" });
const uploadGives = (r: ChunkUploadResult) => vi.fn(async () => r);

describe("stageLargeFile", () => {
  it("gets a slot for the file's size, uploads with its token and returns the staged path", async () => {
    const getSlot = vi.fn(slot);
    const onProgress = vi.fn();
    const upload = uploadGives({ ok: true });
    const r = await stageLargeFile(file, { getSlot, upload, onProgress });
    expect(r).toEqual({ ok: true, path: "gateway-intake/u/x.pdf" });
    expect(getSlot).toHaveBeenCalledWith(10);
    expect(upload).toHaveBeenCalledWith("t", file, onProgress);
  });
  it("passes the server's refusal of the slot through unchanged, without uploading", async () => {
    const upload = vi.fn();
    const r = await stageLargeFile(file, { getSlot: async () => ({ ok: false as const, error: "This file is larger than the 50 MB limit." }), upload });
    expect(r).toEqual({ ok: false, error: "This file is larger than the 50 MB limit." });
    expect(upload).not.toHaveBeenCalled();
  });
  it("reports a failing slot request (server unreachable) as a connection problem", async () => {
    const r = await stageLargeFile(file, { getSlot: async () => { throw new Error("fetch failed"); }, upload: vi.fn() });
    expect(r).toEqual({ ok: false, error: UPLOAD_NETWORK_FAILED });
  });
  it("names each upload failure's cause", async () => {
    const run = (res: ChunkUploadResult) => stageLargeFile(file, { getSlot: slot, upload: uploadGives(res) });
    expect(await run({ ok: false, kind: "expired", sent: 0, total: 10 })).toEqual({ ok: false, error: UPLOAD_EXPIRED });
    expect(await run({ ok: false, kind: "disk_full", sent: 0, total: 10 })).toEqual({ ok: false, error: UPLOAD_DISK_FULL });
    expect(await run({ ok: false, kind: "refused", sent: 0, total: 10 })).toEqual({ ok: false, error: UPLOAD_REFUSED });
    expect(await run({ ok: false, kind: "network", sent: 0, total: 10 })).toEqual({ ok: false, error: UPLOAD_NETWORK_FAILED });
    const midway = await run({ ok: false, kind: "network", sent: 4, total: 10 });
    expect(!midway.ok && midway.error).toMatch(/dropped at 40%/);
  });
  it("treats an uploader that throws as a dropped connection", async () => {
    const r = await stageLargeFile(file, { getSlot: slot, upload: async () => { throw new TypeError("Failed to fetch"); } });
    expect(r).toEqual({ ok: false, error: UPLOAD_NETWORK_FAILED });
  });
});
