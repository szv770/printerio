import { describe, expect, it } from "vitest";
import { APPEARANCE_BOOT_SCRIPT, parseText, parseTheme } from "./appearance";

describe("appearance", () => {
  it("parses only known values, defaulting otherwise", () => {
    expect(parseTheme("dark")).toBe("dark");
    expect(parseTheme("light")).toBe("light");
    expect(parseTheme("purple")).toBe("system");
    expect(parseTheme(null)).toBe("system");
    expect(parseText("large")).toBe("large");
    expect(parseText("huge")).toBe("normal");
  });

  it("boot script is a self-contained statement that cannot throw", () => {
    expect(APPEARANCE_BOOT_SCRIPT.startsWith("(function(){try{")).toBe(true);
    expect(() => new Function(APPEARANCE_BOOT_SCRIPT)).not.toThrow();
  });
});
