import { describe, expect, it } from "vitest";
import { sichaRowLabel } from "./format";

describe("sichaRowLabel", () => {
  it("does not repeat the parsha, in either of the site's label shapes", () => {
    expect(sichaRowLabel("נח - ח\"א ע' 4", "נח")).toBe("ח\"א ע' 4");
    expect(sichaRowLabel("ח\"א ע' 1 (בראשית)", "בראשית")).toBe("ח\"א ע' 1");
  });
  it("keeps a label that says something else", () => {
    expect(sichaRowLabel("ח\"ב ע' 500", "נח")).toBe("ח\"ב ע' 500");
    expect(sichaRowLabel("נח", "נח")).toBe("נח");
  });
});
