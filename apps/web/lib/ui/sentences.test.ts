import { describe, expect, it } from "vitest";
import { isRtlText, splitSentences } from "./sentences";

describe("splitSentences", () => {
  it("splits at the end of a sentence", () => {
    expect(splitSentences("Set it up once. After that, print.")).toEqual(["Set it up once.", "After that, print."]);
    expect(splitSentences("Did it work? Yes! It did... Good.")).toEqual(["Did it work?", "Yes!", "It did...", "Good."]);
    expect(splitSentences("Tap Print. iPhone shows a list.")).toHaveLength(2);
    expect(splitSentences('It says "Unsigned." That is normal.')).toEqual(['It says "Unsigned."', "That is normal."]);
  });
  it("leaves abbreviations, initials, numbers and URLs whole", () => {
    for (const t of [
      "Use a file, e.g. A scan of a page.",
      "Ask Mr. Levi or Dr. Cohen.",
      "Sent by S. Kaplan today.",
      "1. Open the menu",
      "Go to printio.example.com/join to start.",
      "Version 2.5 is ready.",
    ])
      expect(splitSentences(t)).toEqual([t]);
    expect(splitSentences("Read https://example.com/a.B?x=1. Then close it.")).toEqual(["Read https://example.com/a.B?x=1.", "Then close it."]);
  });
  it("splits Hebrew and knows it reads right to left", () => {
    const he = "ההדפסה נשלחה. אפשר לסגור את החלון.";
    expect(splitSentences(he)).toEqual(["ההדפסה נשלחה.", "אפשר לסגור את החלון."]);
    expect(isRtlText(he)).toBe(true);
    expect(isRtlText("Printing א. done")).toBe(false);
    expect(isRtlText("123 שלום")).toBe(true);
  });
});
