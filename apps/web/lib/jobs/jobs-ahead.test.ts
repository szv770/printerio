import { describe, expect, it } from "vitest";
import { countJobsAhead, jobsAheadText } from "./jobs-ahead";

describe("jobsAheadText", () => {
  it("says it plainly", () => {
    expect(jobsAheadText(null)).toBeNull();
    expect(jobsAheadText(0)).toBe("Yours is next");
    expect(jobsAheadText(1)).toBe("1 job ahead of yours");
    expect(jobsAheadText(3)).toBe("3 jobs ahead of yours");
  });
});

function fakeService(counts: { inFlight: number; older: number }) {
  const calls: string[][] = [];
  const builder = (log: string[]) => {
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "neq", "in", "lt"]) {
      b[m] = (...args: unknown[]) => {
        log.push(`${m}:${JSON.stringify(args)}`);
        return b;
      };
    }
    b.then = (resolve: (v: unknown) => void) =>
      resolve({ count: log.some((l) => l.startsWith("in:")) ? counts.inFlight : counts.older, error: null });
    return b;
  };
  return {
    calls,
    from: () => {
      const log: string[] = [];
      calls.push(log);
      return builder(log);
    },
  };
}

describe("countJobsAhead", () => {
  const job = { id: "j", organization_id: "o", printer_id: "p", status: "approved", created_at: "2026-12-18T10:00:00Z" };

  it("adds jobs being sent and older approved jobs on the same printer", async () => {
    const svc = fakeService({ inFlight: 1, older: 2 });
    expect(await countJobsAhead(svc as never, job)).toBe(3);
    for (const log of svc.calls) {
      expect(log).toContain('eq:["organization_id","o"]');
      expect(log).toContain('eq:["printer_id","p"]');
    }
  });

  it("only counts for a job that is still waiting", async () => {
    const svc = fakeService({ inFlight: 1, older: 2 });
    expect(await countJobsAhead(svc as never, { ...job, status: "printing" })).toBeNull();
    expect(await countJobsAhead(svc as never, { ...job, printer_id: null })).toBeNull();
    expect(svc.calls).toHaveLength(0);
  });
});
