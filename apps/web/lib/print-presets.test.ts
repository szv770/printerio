import { describe, expect, it } from "vitest";
import { cleanPresetName, parsePresetSettings, presetAsAgain, suggestPresetName } from "./print-presets";

describe("parsePresetSettings", () => {
  it("keeps good choices", () => {
    const c = parsePresetSettings({ sides: "two", copies: 28, staple: "top-left", booklet: "none", colorMode: "color", paperSize: "11x17", punch: true });
    expect(c).toMatchObject({ sides: "two", copies: 28, staple: "top-left", colorMode: "color", paperSize: "11x17", punch: true, paper: "plain" });
  });

  it("falls back to the plain default for each bad value, and rejects a non-object", () => {
    expect(parsePresetSettings({ sides: "three", copies: 5000, staple: "profile", booklet: "profile", paper: "gold", paperSize: "<x>" })).toMatchObject({
      sides: "one",
      copies: 1,
      staple: "none",
      booklet: "none",
      paper: "plain",
      paperSize: "letter",
    });
    expect(parsePresetSettings(null)).toBeNull();
    expect(parsePresetSettings([1])).toBeNull();
    expect(parsePresetSettings("x")).toBeNull();
  });

  it("never carries a page range", () => {
    expect(presetAsAgain(parsePresetSettings({ pageRange: "1-3" })!).pageRange).toBe("");
  });
});

describe("suggestPresetName", () => {
  it("says copies, sides and what is special", () => {
    expect(suggestPresetName(parsePresetSettings({ copies: 30, sides: "two", staple: "top-left" })!)).toBe("30 copies · Two-sided · Staple");
    expect(suggestPresetName(parsePresetSettings({ copies: 1, booklet: "left", bookletSheet: "tabloid" })!)).toBe("1 copy · Booklet · 11x17");
  });
});

describe("cleanPresetName", () => {
  it("trims and limits", () => {
    expect(cleanPresetName("  Quiz   copies ")).toBe("Quiz copies");
    expect(cleanPresetName("   ")).toBeNull();
    expect(cleanPresetName("x".repeat(41))).toBeNull();
  });
});
