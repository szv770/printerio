import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Sentences } from "./Sentences";

describe("Sentences", () => {
  it("keeps two sentences each together and leaves one sentence alone", () => {
    const two = renderToStaticMarkup(<Sentences>Set it up once. After that, print.</Sentences>);
    expect(two.match(/inline-block/g)).toHaveLength(2);
    expect(two.replace(/<[^>]+>/g, "")).toBe("Set it up once. After that, print.");
    expect(renderToStaticMarkup(<Sentences>Only one sentence here.</Sentences>)).toBe("Only one sentence here.");
  });
  it("sets right to left for Hebrew so the order stays right", () => {
    expect(renderToStaticMarkup(<Sentences>ההדפסה נשלחה. אפשר לסגור.</Sentences>)).toContain('dir="rtl"');
  });
});
