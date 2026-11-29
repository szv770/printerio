import { describe, expect, it } from "vitest";
import { deriveWebUpdateView, MAX_WEB_UPDATE_MESSAGE, narrowWebUpdateStatus, sameWebUpdateStatus } from "./web-update-status";

const NOW = Date.parse("2026-11-29T12:00:00Z");
const minutesAgo = (m: number) => new Date(NOW - m * 60_000).toISOString();

describe("narrowWebUpdateStatus", () => {
  it("keeps a valid report and normalizes the time to ISO", () => {
    expect(narrowWebUpdateStatus({ state: "done", message: "ok", at: "2026-11-29T11:00:00.000+00:00" })).toEqual({ state: "done", message: "ok", at: "2026-11-29T11:00:00.000Z" });
  });

  it("rejects anything without a known state", () => {
    for (const bad of [null, undefined, "done", [], {}, { state: "weird" }, { state: 3 }]) expect(narrowWebUpdateStatus(bad)).toBeNull();
  });

  it("caps the message, collapses whitespace, and tolerates a bad time or missing message", () => {
    const out = narrowWebUpdateStatus({ state: "failed", message: `a\n\n${"x".repeat(900)}`, at: "not a date" });
    expect(out?.message.startsWith("a x")).toBe(true);
    expect(out?.message.length).toBe(MAX_WEB_UPDATE_MESSAGE);
    expect(out?.at).toBeNull();
    expect(narrowWebUpdateStatus({ state: "building" })).toEqual({ state: "building", message: "", at: null });
  });

  it("drops extra fields (only state, message and at are ever stored)", () => {
    expect(Object.keys(narrowWebUpdateStatus({ state: "done", message: "m", at: minutesAgo(1), evil: "x".repeat(10_000) })!)).toEqual(["state", "message", "at"]);
  });

  it("sameWebUpdateStatus compares all three fields", () => {
    const a = { state: "done" as const, message: "m", at: minutesAgo(1) };
    expect(sameWebUpdateStatus(a, { ...a })).toBe(true);
    expect(sameWebUpdateStatus(a, { ...a, message: "n" })).toBe(false);
    expect(sameWebUpdateStatus(null, a)).toBe(false);
  });
});

describe("deriveWebUpdateView", () => {
  it("nothing reported: nothing shown", () => {
    expect(deriveWebUpdateView(null, NOW)).toBeNull();
    expect(deriveWebUpdateView({ state: "nope" }, NOW)).toBeNull();
  });

  it("done / failed with the message and a relative time", () => {
    expect(deriveWebUpdateView({ state: "done", message: "Now running .next-blue.", at: minutesAgo(3) }, NOW)).toEqual({ tone: "success", title: "Website updated", message: "Now running .next-blue.", when: "3 min ago", inProgress: false });
    expect(deriveWebUpdateView({ state: "failed", message: "Did not build.", at: minutesAgo(120) }, NOW)).toMatchObject({ tone: "danger", title: "Website update failed", when: "2 h ago", inProgress: false });
  });

  it("building recently: in progress", () => {
    expect(deriveWebUpdateView({ state: "building", message: "Building...", at: minutesAgo(2) }, NOW)).toMatchObject({ tone: "primary", inProgress: true, when: "2 min ago" });
  });

  it("building for too long: says it may have stopped and stops the page re-reading", () => {
    const view = deriveWebUpdateView({ state: "building", message: "Building...", at: minutesAgo(45) }, NOW);
    expect(view).toMatchObject({ tone: "warning", title: "Website update may have stopped", inProgress: false });
    expect(view?.message).toContain("45 min ago");
  });

  it("building with an unknown time is treated as stale, not as live forever", () => {
    expect(deriveWebUpdateView({ state: "building", message: "x", at: null }, NOW)).toMatchObject({ tone: "warning", when: null, inProgress: false });
  });
});
