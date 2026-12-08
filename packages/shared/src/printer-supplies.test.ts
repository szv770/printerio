import { describe, expect, it } from "vitest";
import { levelFromCounts, narrowSuppliesSnapshot } from "./printer-supplies";

describe("levelFromCounts", () => {
  it("reads the Printer MIB's counts and special values", () => {
    expect(levelFromCounts(0, 550)).toEqual({ level: "empty", percent: 0 });
    expect(levelFromCounts(50, 550)).toEqual({ level: "low", percent: 9 });
    expect(levelFromCounts(400, 550)).toEqual({ level: "ok", percent: 73 });
    expect(levelFromCounts(-3, 550)).toEqual({ level: "ok", percent: null });
    expect(levelFromCounts(-2, 550)).toEqual({ level: "unknown", percent: null });
    expect(levelFromCounts(10, -2)).toEqual({ level: "ok", percent: null });
  });
});

describe("narrowSuppliesSnapshot", () => {
  it("keeps well-formed rows and cleans names", () => {
    const s = narrowSuppliesSnapshot({
      trays: [{ key: "2", printerName: "Cassette 1\u0007", level: "empty", percent: 0, mediaName: "Letter" }],
      supplies: [{ key: "1", name: "Black Toner", level: "low", percent: 12 }],
    });
    expect(s).toEqual({
      trays: [{ key: "2", printerName: "Cassette 1", level: "empty", percent: 0, mediaName: "Letter" }],
      supplies: [{ key: "1", name: "Black Toner", level: "low", percent: 12 }],
    });
  });

  it("drops bad keys, levels, percents, duplicates and junk; nothing usable is null", () => {
    const s = narrowSuppliesSnapshot({
      trays: [
        { key: "__proto__", printerName: "x", level: "ok", percent: 5 },
        { key: "3", printerName: "x", level: "full", percent: 5 },
        { key: "4", printerName: "x", level: "ok", percent: 101 },
        { key: "5", printerName: "", level: "ok", percent: null },
        { key: "6", printerName: "ok", level: "ok", percent: null },
        { key: "6", printerName: "dup", level: "ok", percent: null },
      ],
      supplies: "nope",
    });
    expect(s?.trays.map((t) => t.key)).toEqual(["6"]);
    expect(narrowSuppliesSnapshot({ trays: [], supplies: [] })).toBeNull();
    expect(narrowSuppliesSnapshot("x")).toBeNull();
  });

  it("caps the number of rows", () => {
    const trays = Array.from({ length: 40 }, (_, i) => ({ key: String(i + 1), printerName: "T", level: "ok", percent: null }));
    expect(narrowSuppliesSnapshot({ trays })?.trays.length).toBe(16);
  });
});
