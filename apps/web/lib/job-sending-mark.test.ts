import { describe, expect, it } from "vitest";
import { formatWaitingMarker, planRelease, withSendingMark } from "@printio/shared";
import { jobStatusCell } from "@/lib/admin/all-jobs";
import { jobMessage } from "@/lib/gateway/http";
import { friendlyFailureMessage } from "@/lib/job-failure";
import { jobHeadline } from "@/lib/job-headline";
import { buildJobProgress, jobAttentionLine } from "@/lib/job-progress";
import { jobStatusDisplay } from "@/lib/job-status-labels";
import { jobWaitingLine } from "@/lib/job-waiting";

const waiting = formatWaitingMarker({ since: Date.parse("2026-01-01T00:00:00Z"), tries: 2, kind: "unknown" });

describe("the sending mark left on a job (lease expired: back in the queue)", () => {
  it.each(["approved", "claimed", "downloading", "failed", "completed", "cancelled"])("is never shown to a person while %s", (status) => {
    for (const errorMessage of [withSendingMark(null), withSendingMark(waiting)]) {
      const shown = [
        jobStatusCell(status, errorMessage).label,
        jobStatusDisplay(status, errorMessage).label,
        jobHeadline(status, errorMessage),
        jobWaitingLine({ status, errorMessage }),
        jobMessage({ status, errorMessage }),
        jobAttentionLine({ status, errorMessage }),
        buildJobProgress({ status, errorMessage, events: [] } as never),
        friendlyFailureMessage(errorMessage),
      ];
      expect(JSON.stringify(shown)).not.toContain("[printio:");
    }
  });

  it("does not disturb the waiting counters", () => {
    const plan = planRelease({ previous: withSendingMark(waiting), now: Date.parse("2026-01-01T00:05:00Z"), windowMs: 3_600_000, kind: "unknown" });
    expect(plan).toMatchObject({ action: "wait", tries: 3, since: Date.parse("2026-01-01T00:00:00Z") });
  });
});
