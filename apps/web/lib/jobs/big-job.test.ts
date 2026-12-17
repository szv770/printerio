import { describe, expect, it } from "vitest";
import { bigJobLimit } from "./big-job";

describe("bigJobLimit", () => {
  it("uses the organization's limit for the job's colour mode", () => {
    const s = { big_job_bw_sheets: 500, big_job_color_sheets: 40 };
    expect(bigJobLimit(s, "bw")).toBe(500);
    expect(bigJobLimit(s, "color")).toBe(40);
  });
  it("falls back to 1000 black-and-white / 150 colour when unset or invalid", () => {
    expect(bigJobLimit(null, "bw")).toBe(1000);
    expect(bigJobLimit({ big_job_color_sheets: 0 }, "color")).toBe(150);
  });
});
