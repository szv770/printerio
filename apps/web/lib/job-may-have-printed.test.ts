import { describe, expect, it } from "vitest";
import { jobHeadline } from "@/lib/job-headline";

describe("a job that may already have printed", () => {
  it("says so in plain words, never the raw marker", () => {
    expect(jobHeadline("failed", "[printio:may-have-printed] Check the printer before you press Try again.")).toEqual({
      sentence: "It may already have printed",
      tone: "warning",
      detail: "Check the printer before you press Try again.",
    });
  });
});
