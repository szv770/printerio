import { describe, expect, it } from "vitest";
import { offeredLevels } from "./levels";

describe("the 24-hour choices offered", () => {
  it("leaves Look only out while the switch is on, keeps it when off", () => {
    expect(offeredLevels(true, null)).toEqual(["fix", "full"]);
    expect(offeredLevels(false, null)).toEqual(["look", "fix", "full"]);
  });

  it("only offers more than what is allowed already", () => {
    expect(offeredLevels(false, "fix")).toEqual(["full"]);
    expect(offeredLevels(true, "full")).toEqual([]);
  });
});
