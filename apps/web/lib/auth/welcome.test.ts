import { describe, expect, it } from "vitest";
import { checkDisplayName, needsWelcome } from "./welcome";

describe("needsWelcome", () => {
  it("asks only a member with no print code", () => {
    expect(needsWelcome({ user_code: null })).toBe(true);
    expect(needsWelcome({ user_code: "ML" })).toBe(false);
    expect(needsWelcome({})).toBe(false);
  });
});

describe("checkDisplayName", () => {
  it("tidies spaces and accepts names in any script", () => {
    expect(checkDisplayName("  Mendel   Levi ")).toEqual({ ok: true, value: "Mendel Levi" });
    expect(checkDisplayName("מענדל לוי")).toEqual({ ok: true, value: "מענדל לוי" });
  });
  it("refuses blanks, emails, numbers only and very long names", () => {
    for (const bad of ["", "   ", null, "a@b.org", "123", "x".repeat(81)]) expect(checkDisplayName(bad).ok).toBe(false);
  });
});
