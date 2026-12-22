import { describe, expect, it } from "vitest";
import { duplicateKey, minutesAgo } from "./duplicate-guard";

describe("duplicateKey", () => {
  const a = new Uint8Array([1, 2, 3]);
  it("is the same for the same bytes and the same settings, whatever the key order", () => {
    expect(duplicateKey(a, { copies: 2, sides: "one" })).toBe(duplicateKey(new Uint8Array([1, 2, 3]), { sides: "one", copies: 2 }));
  });
  it("differs when the file or any setting differs", () => {
    expect(duplicateKey(a, { copies: 2 })).not.toBe(duplicateKey(a, { copies: 3 }));
    expect(duplicateKey(a, { copies: 2 })).not.toBe(duplicateKey(new Uint8Array([1, 2, 4]), { copies: 2 }));
  });
});

describe("minutesAgo", () => {
  it("rounds to whole minutes, never negative", () => {
    const now = new Date("2026-12-17T12:02:00Z");
    expect(minutesAgo("2026-12-17T12:00:20Z", now)).toBe(2);
    expect(minutesAgo("2026-12-17T12:03:00Z", now)).toBe(0);
  });
});
