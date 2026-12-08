import { describe, expect, it } from "vitest";
import { offeredPaperSizes, paperSizeById, paperSizeMatches } from "./paper-catalog";

const tabloid = paperSizeById("tabloid")!;
const letter = paperSizeById("letter")!;

describe("paper size search", () => {
  it("finds Tabloid / Ledger by either name, by 11x17 in any spelling, and by 'big'", () => {
    for (const q of ["tabloid", "Ledger", "11x17", "11 x 17", "11 × 17", "11 by 17", "big", "tab"]) {
      expect(paperSizeMatches(q, tabloid), q).toBe(true);
    }
    expect(paperSizeMatches("ledger", letter)).toBe(false);
  });
  it("finds Letter as regular paper or by 8.5x11; every word must match", () => {
    expect(paperSizeMatches("regular", letter)).toBe(true);
    expect(paperSizeMatches("8.5 x 11", letter)).toBe(true);
    expect(paperSizeMatches("letter legal", letter)).toBe(false);
    expect(paperSizeMatches("", letter)).toBe(true);
  });
});

describe("offeredPaperSizes", () => {
  it("offers what the printer declares, in any spelling, Letter first", () => {
    expect(offeredPaperSizes(["Ledger", "letter"]).map((p) => p.id)).toEqual(["letter", "tabloid"]);
    expect(offeredPaperSizes(["11x17"]).map((p) => p.id)).toEqual(["tabloid"]);
  });
  it("never offers a size Printio cannot print yet, even when declared", () => {
    expect(offeredPaperSizes(["letter", "a4", "legal"]).map((p) => p.id)).toEqual(["letter"]);
  });
});
