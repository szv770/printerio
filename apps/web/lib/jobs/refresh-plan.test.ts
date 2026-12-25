import { describe, expect, it } from "vitest";
import { JOB_STATES } from "@printio/shared";
import { buildJobProgress } from "@/lib/job-progress";
import { completionTail, jobStillMoving } from "./refresh-plan";

const moving = (status: string, attemptCount = 0, maxAttempts = 3) =>
  jobStillMoving(status, buildJobProgress({ status, attemptCount, maxAttempts }));

describe("jobStillMoving", () => {
  it("stops for every final state", () => {
    for (const s of ["completed", "cancelled", "denied", "rejected", "expired"]) expect(moving(s), s).toBe(false);
    expect(moving("failed", 3, 3)).toBe(false);
  });
  it("goes on for every state that can still change", () => {
    const final = ["completed", "cancelled", "denied", "rejected", "expired", "failed"];
    for (const s of JOB_STATES.filter((x) => !final.includes(x))) expect(moving(s), s).toBe(true);
    expect(moving("failed", 1, 3)).toBe(true);
  });
});

describe("completionTail", () => {
  const now = Date.parse("2026-01-01T12:00:00Z");
  it("is short and bounded just after the job completes (printer confirmation, printer trouble)", () => {
    const tail = completionTail("completed", "2026-01-01T11:59:50Z", now, false);
    expect(tail.length).toBeGreaterThan(0);
    expect(tail.length).toBeLessThanOrEqual(4);
    expect(Math.max(...tail)).toBeLessThanOrEqual(60_000);
  });
  it("runs when the page watched it complete, whatever this computer's clock says", () => {
    expect(completionTail("completed", "2026-01-01T09:00:00Z", now, true).length).toBeGreaterThan(0);
  });
  it("is empty for an old completed job and for other states", () => {
    expect(completionTail("completed", "2026-01-01T11:00:00Z", now, false)).toEqual([]);
    expect(completionTail("cancelled", "2026-01-01T11:59:59Z", now, true)).toEqual([]);
  });
});
