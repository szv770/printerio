import { describe, expect, it } from "vitest";
import { aggregatePrinterBilling, parsePeriod, periodBounds, type BillingJobRow } from "./printer-billing";

const job = (o: Partial<BillingJobRow>): BillingJobRow => ({
  createdBy: "u1",
  colorMode: "bw",
  status: "completed",
  estimatedPrintedSides: 2,
  estimatedCostCents: 4,
  createdAt: "2026-12-03T10:00:00Z",
  ...o,
});

describe("aggregatePrinterBilling", () => {
  it("splits colour and B&W sides per member, sums cost, and skips other months and unprinted jobs", () => {
    const rows = aggregatePrinterBilling(
      [
        job({}),
        job({ colorMode: "color", estimatedPrintedSides: 3, estimatedCostCents: 30 }),
        job({ createdBy: "u2", estimatedCostCents: null }),
        job({ status: "rejected" }),
        job({ status: "held" }),
        job({ createdAt: "2026-11-30T23:00:00Z" }),
      ],
      "2026-12",
      (id) => id.toUpperCase(),
    );
    expect(rows).toEqual([
      { userId: "u1", label: "U1", jobs: 2, colorSides: 3, bwSides: 2, costCents: 34 },
      { userId: "u2", label: "U2", jobs: 1, colorSides: 0, bwSides: 2, costCents: null },
    ]);
  });
});

describe("period helpers", () => {
  it("accepts YYYY-MM only and gives UTC month bounds", () => {
    expect(parsePeriod("2026-13", "2026-12")).toBe("2026-12");
    expect(parsePeriod("2026-02", "x")).toBe("2026-02");
    expect(periodBounds("2026-12")).toEqual({ start: "2026-12-01T00:00:00.000Z", end: "2027-01-01T00:00:00.000Z" });
  });
});
