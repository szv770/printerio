import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });
import { analyzePdfContent } from "./content-analysis";
import { ccittScanPdf, scanPdf } from "./test-scan";

// 2026-11-29: an old black-and-white scanned pamphlet came out "enlarged too much and cut off". Its pages are CCITT
// images, which the server could not decode (no wasm), so the scan was measured as white and only what was printed on
// top of it (a page number, a stamp) counted as ink.
describe("analyzePdfContent on black-and-white (CCITT) scans", () => {
  const TEXT = { x0: 0.125, y0: 0.08, x1: 0.875, y1: 0.9 };
  const PAGE_NUMBER = { x: 296, y: 30, width: 20, height: 10 };

  it("measures the scan's own ink, not only a page number printed on top of it", async () => {
    const [c] = (await analyzePdfContent(await ccittScanPdf([{ width: 612, height: 792, ink: TEXT, mark: PAGE_NUMBER }])))!;
    if (c?.kind !== "content") throw new Error(`expected content, got ${c?.kind}`);
    expect(c.box.x0).toBeLessThanOrEqual(TEXT.x0 * 612 + 1);
    expect(c.box.x1).toBeGreaterThanOrEqual(TEXT.x1 * 612 - 1);
    expect(c.box.y1).toBeGreaterThanOrEqual(792 * (1 - TEXT.y0) - 1);
    expect(c.box.y0).toBeLessThanOrEqual(PAGE_NUMBER.y);
  });

  it("a CCITT scan with text on it is content, not blank, and still crops to its ink", async () => {
    const [c] = (await analyzePdfContent(await ccittScanPdf([{ width: 612, height: 792, ink: { x0: 0.5, y0: 0.5, x1: 0.75, y1: 0.6 } }])))!;
    if (c?.kind !== "content") throw new Error(`expected content, got ${c?.kind}`);
    expect(c.scan).toBe(true);
    expect(c.box.x0).toBeGreaterThan(0.4 * 612);
    expect(c.box.x0).toBeLessThanOrEqual(0.5 * 612 + 1);
    expect(c.box.x1).toBeGreaterThanOrEqual(0.75 * 612 - 1);
    expect(c.box.y1).toBeGreaterThanOrEqual(792 * 0.5 - 1);
  });

  it("an image that cannot be decoded is never measured smaller than the image itself", async () => {
    const [c] = (await analyzePdfContent(await ccittScanPdf([{ width: 612, height: 792, ink: TEXT, mark: PAGE_NUMBER, corrupt: true }])))!;
    if (c?.kind !== "content") throw new Error(`expected content, got ${c?.kind}`);
    expect(c.scan).toBeFalsy();
    expect(c.box).toEqual({ x0: 0, y0: 0, x1: 612, y1: 792 });
  });
});

describe("analyzePdfContent on scans (one full-page image per page)", () => {
  it("finds where the ink really is, not the image's whole rectangle", async () => {
    // A Letter scan whose ink sits in the top-right: x from 50% to 90%, y (from the top) from 8% to 40%.
    const bytes = await scanPdf([{ width: 612, height: 792, ink: { x0: 0.5, y0: 0.08, x1: 0.9, y1: 0.4 } }]);
    const [c] = (await analyzePdfContent(bytes))!;
    if (c?.kind !== "content") throw new Error(`expected content, got ${c?.kind}`);
    expect(c.scan).toBe(true);
    // PDF coordinates have y up: the ink's bottom is 40% from the top = 60% of the height up.
    const tol = 14; // a few pixels at ~100 dpi plus the safety padding
    expect(c.box.x0).toBeGreaterThanOrEqual(0.5 * 612 - tol);
    expect(c.box.x0).toBeLessThanOrEqual(0.5 * 612 + 1); // never inside the ink: nothing may be cut
    expect(c.box.x1).toBeGreaterThanOrEqual(0.9 * 612 - 1);
    expect(c.box.x1).toBeLessThanOrEqual(0.9 * 612 + tol);
    expect(c.box.y1).toBeGreaterThanOrEqual(792 * (1 - 0.08) - 1);
    expect(c.box.y1).toBeLessThanOrEqual(792 * (1 - 0.08) + tol);
    expect(c.box.y0).toBeGreaterThanOrEqual(792 * (1 - 0.4) - tol);
    expect(c.box.y0).toBeLessThanOrEqual(792 * (1 - 0.4) + 1);
  });

  it("a blank white scan is blank", async () => {
    const [c] = (await analyzePdfContent(await scanPdf([{ width: 612, height: 792, ink: null }])))!;
    expect(c?.kind).toBe("blank");
  });

  it("works for every page size in one document", async () => {
    const bytes = await scanPdf([
      { width: 612, height: 792, ink: { x0: 0.1, y0: 0.1, x1: 0.9, y1: 0.9 } },
      { width: 842, height: 595, ink: { x0: 0.3, y0: 0.2, x1: 0.6, y1: 0.7 } },
    ]);
    const res = (await analyzePdfContent(bytes))!;
    expect(res).toHaveLength(2);
    for (const c of res) expect(c.kind).toBe("content");
    const land = res[1]!;
    if (land.kind !== "content") throw new Error("x");
    expect(land.box.x0).toBeGreaterThan(0.25 * 842); // clearly tighter than the whole page
    expect(land.box.x1).toBeLessThan(0.7 * 842);
  });
});
