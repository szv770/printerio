import { describe, expect, it } from "vitest";
import { MEDIA_TYPES } from "@printio/shared";
import { isOneSidedOnlyPaper, PAPER_TYPES, paperTypeById, paperTypeLabel, paperTypeMatches, skipsNameStamp } from "./paper-types";

describe("paper types", () => {
  it("lists Plain plus every printer type exactly once, Plain first", () => {
    const ids = PAPER_TYPES.map((p) => p.id);
    expect(ids[0]).toBe("plain");
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids.slice(1)].sort()).toEqual([...MEDIA_TYPES].sort());
  });

  it("only Plain is proven; every other type is new and untested", () => {
    expect(PAPER_TYPES.filter((p) => p.proven).map((p) => p.id)).toEqual(["plain"]);
  });

  it("custom types are named in plain words", () => {
    expect(paperTypeLabel("custom1")).toBe("Custom type 1");
    expect(paperTypeById("custom8")?.detail).toMatch(/printer's panel/);
  });

  it("search finds a type by its name, another name or its description", () => {
    const find = (q: string) => PAPER_TYPES.filter((p) => paperTypeMatches(q, p)).map((p) => p.id);
    expect(find("label")).toContain("labels");
    expect(find("sticker")).toEqual(["labels"]);
    expect(find("overhead")).toEqual(["transparency"]);
    expect(find("glossy")).toEqual(["coated"]);
    expect(find("see-through")).toContain("vellum");
    expect(find("custom 3")).toContain("custom3");
    expect(find("")).toHaveLength(PAPER_TYPES.length);
    expect(find("zzzz")).toEqual([]);
  });

  it("labels, transparency, envelope and index tabs are one-sided only; those and cardstock get no name stamp", () => {
    expect(PAPER_TYPES.filter((p) => isOneSidedOnlyPaper(p.id)).map((p) => p.id).sort()).toEqual(["envelope", "indextabs", "labels", "transparency"]);
    expect(PAPER_TYPES.filter((p) => skipsNameStamp(p.id)).map((p) => p.id).sort()).toEqual(["cardstock", "envelope", "indextabs", "labels", "transparency"]);
    expect(skipsNameStamp(null)).toBe(false);
    expect(skipsNameStamp("plain")).toBe(false);
  });
});
