import { describe, expect, it, vi } from "vitest";
import { fitsInForm, sendSources, type SentPaths } from "./send-sources";

const MB = 1024 * 1024;
const file = (name: string, size: number) => new File([new Uint8Array(size)], name, { type: "application/pdf" });
const deps = () => {
  let n = 0;
  return {
    getSlot: vi.fn(async () => ({ ok: true as const, path: `gateway-intake/u1/${++n}.pdf`, token: `t${n}` })),
    upload: vi.fn(async () => ({ ok: true as const })),
  };
};

describe("fitsInForm", () => {
  it("counts the files together: many small ones never add up to a form the server cuts off", () => {
    const sizes = Array.from({ length: 12 }, () => 1 * MB);
    const inForm = fitsInForm(sizes);
    expect(inForm.filter(Boolean)).toHaveLength(3);
  });
});

describe("sendSources", () => {
  it("keeps small files in the form and uploads the rest first", async () => {
    const d = deps();
    const data = new FormData();
    expect(await sendSources(data, [file("a.pdf", 1000), file("b.pdf", 6 * MB), file("c.pdf", 6 * MB)], new WeakMap(), d)).toEqual({ ok: true });
    expect(data.get("file-0")).toBeInstanceOf(File);
    expect(data.has("file-1")).toBe(false);
    expect(data.get("staged-1")).toBe("gateway-intake/u1/1.pdf");
    expect(data.get("staged-2")).toBe("gateway-intake/u1/2.pdf");
  });

  it("does not upload the same file again on a second try, unless it is old", async () => {
    const d = deps();
    const sent: SentPaths = new WeakMap();
    const big = file("b.pdf", 6 * MB);
    let now = 0;
    await sendSources(new FormData(), [big], sent, { ...d, now: () => now });
    await sendSources(new FormData(), [big], sent, { ...d, now: () => now });
    expect(d.upload).toHaveBeenCalledTimes(1);
    now = 21 * 60 * 1000;
    await sendSources(new FormData(), [big], sent, { ...d, now: () => now });
    expect(d.upload).toHaveBeenCalledTimes(2);
  });

  it("stops with the reason when an upload fails, and refuses too much before sending anything", async () => {
    const d = deps();
    d.getSlot.mockResolvedValueOnce({ ok: false, error: "Too many uploads" } as never);
    expect(await sendSources(new FormData(), [file("b.pdf", 6 * MB)], new WeakMap(), d)).toEqual({ ok: false, error: "Too many uploads" });
    const huge = { size: 91 * MB } as File;
    expect(await sendSources(new FormData(), [huge], new WeakMap(), d)).toMatchObject({ ok: false, error: expect.stringMatching(/too large/) });
    expect(d.upload).not.toHaveBeenCalled();
  });
});
