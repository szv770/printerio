import { describe, expect, it } from "vitest";
import { mergeTrayLabels, sanitizeTrayLabel, suggestTrayLabel, TRAY_LABEL_MAX } from "./tray-labels";

describe("sanitizeTrayLabel", () => {
  it("trims, strips control and direction characters, collapses spaces and caps the length", () => {
    expect(sanitizeTrayLabel("  Ledger\u0007 (11x17)\n ")).toBe("Ledger (11x17)");
    expect(sanitizeTrayLabel("a\u202eb")).toBe("ab");
    expect(sanitizeTrayLabel("x".repeat(100))).toHaveLength(TRAY_LABEL_MAX);
    expect(sanitizeTrayLabel(42)).toBe("");
    expect(sanitizeTrayLabel("   ")).toBe("");
  });
});

describe("mergeTrayLabels (what an admin's Save writes)", () => {
  it("sets names only for trays in the snapshot; an empty field removes a name", () => {
    const submitted = new Map<string, unknown>([
      ["1", " Booklet paper "],
      ["2", ""],
      ["7", "Not a reported tray"],
      ["abc", "bad key"],
    ]);
    expect(mergeTrayLabels({ "2": "Old", "5": "Kept" }, ["1", "2"], submitted)).toEqual({ "1": "Booklet paper", "5": "Kept" });
  });
  it("ignores a malformed stored value and bad keys even if the snapshot lists them", () => {
    expect(mergeTrayLabels([], ["0", "100", "3"], new Map([["0", "x"], ["100", "y"], ["3", "Letter"]]))).toEqual({ "3": "Letter" });
    expect(mergeTrayLabels({ "1": 5, "x": "y" }, [], new Map())).toEqual({});
  });
});

describe("suggestTrayLabel (a guess from the printer's tray name)", () => {
  it("matches the owner's Kyocera trays case-insensitively", () => {
    expect(suggestTrayLabel("Cassette 1")).toBe("Booklet paper (Letter, long edge)");
    expect(suggestTrayLabel("CASSETTE 2")).toBe("Ledger (11x17)");
    expect(suggestTrayLabel("cassette 3")).toBe("Letter");
    expect(suggestTrayLabel("Cassette 4")).toBe("Letter");
    expect(suggestTrayLabel("MP Tray")).toBe("Cardstock (bypass)");
    expect(suggestTrayLabel("Bypass")).toBe("Cardstock (bypass)");
  });
  it("has no guess for anything else", () => {
    expect(suggestTrayLabel("Cassette 5")).toBeNull();
    expect(suggestTrayLabel("Tray 1")).toBeNull();
  });
});
