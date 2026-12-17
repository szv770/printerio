import { beforeEach, describe, expect, it, vi } from "vitest";

const UID = "11111111-1111-4111-8111-111111111111";

/** The print server's file bucket, faked: size() is what is on disk (null = not there), download() its bytes. */
const bucket = {
  size: vi.fn(async (_k: string): Promise<number | null> => null),
  download: vi.fn(async (_k: string): Promise<{ data: Blob | null; error: { message: string } | null }> => ({ data: null, error: { message: "Object not found" } })),
  remove: vi.fn(async (_k: string[]) => ({ data: [], error: null })),
  createSignedUploadToken: vi.fn((k: string, _size: number) => ({ data: { path: k, token: "tok" }, error: null }) as { data: { path: string; token: string } | null; error: { message: string } | null }),
};
vi.mock("@/lib/files/store", () => ({ fileBucket: () => bucket }));

const { stagedPathFor, isOwnStagedPath, loadStagedPdf, createUploadSlot, DIRECT_UPLOAD_THRESHOLD_BYTES } = await import("./staged-upload");

function stored(bytes: Uint8Array | null, size: number | null = bytes ? bytes.byteLength : null) {
  bucket.size.mockResolvedValue(size);
  bucket.download.mockResolvedValue(bytes ? { data: new Blob([bytes as BlobPart]), error: null } : { data: null, error: { message: "Object not found" } });
}

beforeEach(() => {
  vi.clearAllMocks();
  stored(null);
});

describe("staged paths", () => {
  it("builds a unique pdf path under gateway-intake/<userId>/ and recognises only the caller's own", () => {
    const a = stagedPathFor(UID);
    expect(a).toMatch(new RegExp(`^gateway-intake/${UID}/[0-9a-f-]{36}\\.pdf$`));
    expect(stagedPathFor(UID)).not.toBe(a);
    expect(isOwnStagedPath(UID, a)).toBe(true);
    expect(isOwnStagedPath("other", a)).toBe(false);
    expect(isOwnStagedPath(UID, `gateway-intake/${UID}/../x.pdf`)).toBe(false);
    expect(isOwnStagedPath(UID, "org/o/jobs/j/original.pdf")).toBe(false);
    expect(isOwnStagedPath(UID, `gateway-intake/${UID}/abc.pdf`)).toBe(false);
    expect(isOwnStagedPath(UID, undefined)).toBe(false);
  });
  it("sends files above ~3.5 MB the direct way", () => {
    expect(DIRECT_UPLOAD_THRESHOLD_BYTES).toBe(3_500_000);
  });
});

describe("createUploadSlot", () => {
  it("returns an own staged path and a token for exactly the claimed size", async () => {
    const r = await createUploadSlot(UID, 5_000_000);
    expect(r).toMatchObject({ ok: true, token: "tok" });
    if (r.ok) expect(isOwnStagedPath(UID, r.path)).toBe(true);
    expect(bucket.createSignedUploadToken).toHaveBeenCalledWith(expect.any(String), 5_000_000);
  });
  it("refuses an empty or nonsense size before making a slot", async () => {
    for (const n of [0, -1, 1.5, Number.NaN]) expect(await createUploadSlot(UID, n)).toEqual({ ok: false, error: "This file is empty." });
    expect(bucket.createSignedUploadToken).not.toHaveBeenCalled();
  });
  it("fails plainly when the slot cannot be made", async () => {
    bucket.createSignedUploadToken.mockReturnValueOnce({ data: null, error: { message: "Invalid file name." } });
    expect(await createUploadSlot(UID, 10)).toMatchObject({ ok: false, error: expect.stringMatching(/could not prepare the upload/i) });
  });
});

describe("loadStagedPdf", () => {
  const path = stagedPathFor(UID);
  it("rejects a path that is not the caller's, without touching the disk", async () => {
    stored(new Uint8Array([1]));
    expect(await loadStagedPdf(UID, "gateway-intake/someone-else/x.pdf", 100)).toMatchObject({ ok: false });
    expect(await loadStagedPdf(UID, `gateway-intake/${UID}/../x.pdf`, 100)).toMatchObject({ ok: false });
    expect(bucket.size).not.toHaveBeenCalled();
    expect(bucket.download).not.toHaveBeenCalled();
  });
  it("returns the bytes of a staged file within the limit", async () => {
    stored(new Uint8Array([1, 2, 3]));
    const r = await loadStagedPdf(UID, path, 100);
    expect(r.ok && Array.from(r.bytes)).toEqual([1, 2, 3]);
  });
  it("refuses a file over the limit by its size on disk, without reading it, and removes it", async () => {
    stored(new Uint8Array([1]), 500);
    const r = await loadStagedPdf(UID, path, 100);
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/larger than/i) });
    expect(bucket.download).not.toHaveBeenCalled();
    expect(bucket.remove).toHaveBeenCalledWith([path]);
  });
  it("still checks the real size after reading when the size is unknown (an old file in Supabase)", async () => {
    stored(new Uint8Array(200), null);
    expect(await loadStagedPdf(UID, path, 100)).toMatchObject({ ok: false, error: expect.stringMatching(/larger than/i) });
    expect(bucket.remove).toHaveBeenCalledWith([path]);
  });
  it("says the upload did not finish when the file is missing", async () => {
    expect(await loadStagedPdf(UID, path, 100)).toMatchObject({ ok: false, error: expect.stringMatching(/didn't finish uploading/i) });
  });
});
