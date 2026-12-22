import { describe, expect, it } from "vitest";
import { bigJobLimit, bigJobLimitFor, endOfLocalDay, orgTimeZone } from "./big-job";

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

describe("endOfLocalDay", () => {
  it("is the next local midnight in the organization's time zone", () => {
    // 2026-12-17 18:30 in New York (EST, UTC-5) -> midnight New York = 2026-12-18 05:00 UTC
    expect(endOfLocalDay(new Date("2026-12-17T23:30:00Z"), "America/New_York").toISOString()).toBe("2026-12-18T05:00:00.000Z");
    // 01:00 UTC on the 18th is still the 17th in New York
    expect(endOfLocalDay(new Date("2026-12-18T01:00:00Z"), "America/New_York").toISOString()).toBe("2026-12-18T05:00:00.000Z");
    expect(endOfLocalDay(new Date("2026-12-17T10:00:00Z"), "Asia/Jerusalem").toISOString()).toBe("2026-12-17T22:00:00.000Z");
  });
  it("handles a daylight-saving change (New York, 2026-03-08)", () => {
    expect(endOfLocalDay(new Date("2026-03-08T15:00:00Z"), "America/New_York").toISOString()).toBe("2026-03-09T04:00:00.000Z");
  });
  it("falls back to New York for a missing or invalid zone", () => {
    expect(orgTimeZone({ timezone: "Not/AZone" })).toBe("America/New_York");
    expect(orgTimeZone({ timezone: "Europe/London" })).toBe("Europe/London");
  });
});

describe("bigJobLimitFor", () => {
  const org = { big_job_bw_sheets: 1000, big_job_color_sheets: 150 };
  it("the lower of the organization's and the printer's own limit asks first", () => {
    expect(bigJobLimitFor(org, { big_job_color_sheets: 50 }, "color")).toBe(50);
    expect(bigJobLimitFor(org, { big_job_bw_sheets: 5000 }, "bw")).toBe(1000);
  });
  it("a printer without its own limit uses the organization's", () => {
    expect(bigJobLimitFor(org, null, "bw")).toBe(1000);
    expect(bigJobLimitFor(org, { big_job_bw_sheets: null }, "bw")).toBe(1000);
  });
});
