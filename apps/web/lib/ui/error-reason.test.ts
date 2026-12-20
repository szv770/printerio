import { describe, expect, it } from "vitest";
import { errorReason, withReason } from "./error-reason";

describe("errorReason", () => {
  it("keeps the error type when it says something", () => {
    expect(errorReason(new TypeError("Failed to fetch"))).toBe("TypeError: Failed to fetch");
    expect(errorReason(new Error("preview download failed (404)"))).toBe("preview download failed (404)");
  });
  it("is one short line, or nothing", () => {
    expect(errorReason(new Error("a\n  b"))).toBe("a b");
    expect(errorReason("x".repeat(300))!.length).toBe(140);
    expect(errorReason(undefined)).toBeNull();
    expect(withReason("It failed.", {})).toBe("It failed.");
    expect(withReason("It failed.", new Error("boom"))).toBe("It failed. (Reason: boom)");
  });
});
