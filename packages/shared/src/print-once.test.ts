import { describe, expect, it } from "vitest";
import { formatMayHavePrinted, hasSendingMark, parseMayHavePrinted, withSendingMark } from "./print-once.js";
import { formatWaitingMarker, parseWaitingMarker } from "./waiting.js";

describe("print-once markers", () => {
  it("the sending mark is added once and keeps the waiting counters in front of it", () => {
    const waiting = formatWaitingMarker({ since: Date.parse("2026-01-01T00:00:00Z"), tries: 3, kind: "unavailable" });
    const marked = withSendingMark(waiting);
    expect(withSendingMark(marked)).toBe(marked);
    expect(hasSendingMark(marked)).toBe(true);
    expect(hasSendingMark(waiting)).toBe(false);
    expect(parseWaitingMarker(marked)?.tries).toBe(3);
  });

  it("may-have-printed round-trips and ignores anything else", () => {
    expect(parseMayHavePrinted(formatMayHavePrinted("Check the printer."))).toBe("Check the printer.");
    expect(parseMayHavePrinted("printer jammed")).toBeNull();
  });
});
