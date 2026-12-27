import { describe, expect, it } from "vitest";
import type { AttentionItem } from "@/lib/home/admin-home";
import { adminWarnings, decidedByText, jevText, warningFacts, WARNING_KINDS, WARNINGS, type WarningRow } from "./warnings";

const now = new Date("2026-03-10T12:00:00Z");
const ago = (min: number) => new Date(now.getTime() - min * 60_000).toISOString();
let n = 0;
const row = (over: Partial<WarningRow> = {}): WarningRow => ({
  id: `p${++n}`, kind: "server_offline", audience: "team", opened_at: ago(60), last_seen_at: ago(1), solved_at: null, told_at: null, solved_told_at: null, taken_at: null, ...over,
});
const item = (id: AttentionItem["id"], note = ""): AttentionItem => ({ id, severity: "danger", title: id, note, href: "/x", action: "Check" });

describe("what a school's admin reads", () => {
  it("says told only once told, and on it only once taken", () => {
    const say = (over: Partial<WarningRow>) => adminWarnings([row(over)], [], now).notes[0]!.text;
    expect(say({})).toBe("We noticed your print server is offline. The Printio team will be told.");
    expect(say({ told_at: ago(5) })).toBe("We noticed your print server is offline. The Printio team has been told.");
    expect(say({ told_at: ago(5), taken_at: ago(1) })).toBe("We noticed your print server is offline. The Printio team is on it.");
  });

  it("does not warn twice: a school note gives way, a team note replaces the item and keeps what it said", () => {
    const attention = [item("agents", "Office PC was last seen 3 h ago."), item("approvals")];
    const school = adminWarnings([row({ audience: "school" })], attention, now);
    expect(school.notes).toEqual([]);
    expect(school.attention).toHaveLength(2);
    const team = adminWarnings([row()], attention, now);
    expect(team.notes[0]!.detail).toBe("Office PC was last seen 3 h ago.");
    expect(team.attention.map((a) => a.id)).toEqual(["approvals"]);
    expect(adminWarnings([row({ audience: "school", kind: "printer" })], attention, now).notes[0]!.text).toBe(WARNINGS.printer.school);
  });

  it("shows at most three, worst and newest first, and nothing unknown or a day stale", () => {
    const rows = [
      row({ kind: "printer" }),
      row({ kind: "update_failed" }),
      row({ kind: "jobs_stuck" }),
      row({ kind: "server_offline" }),
      row({ kind: "something_new" }),
      row({ kind: "jobs_failing", last_seen_at: ago(60 * 25) }),
    ];
    expect(adminWarnings(rows, [], now).notes.map((x) => x.kind)).toEqual(["server_offline", "jobs_stuck", "update_failed"]);
  });

  it("says solved for a day, only if the team had been told and it is not back", () => {
    const solved = (over: Partial<WarningRow>) => adminWarnings([row({ solved_at: ago(30), told_at: ago(50), ...over })], [], now).solved.map((s) => s.text);
    expect(solved({})).toEqual(["Solved: your print server is back."]);
    expect(solved({ told_at: null })).toEqual([]);
    // Closed because the school was no longer watched: nothing was fixed.
    expect(solved({ solved_told_at: ago(30) })).toEqual([]);
    expect(solved({ audience: "school" })).toEqual([]);
    expect(solved({ solved_at: ago(60 * 25) })).toEqual([]);
    expect(adminWarnings([row({ solved_at: ago(30), told_at: ago(50) }), row()], [], now).solved).toEqual([]);
  });

  it("has words for every kind the database allows", () => {
    expect([...WARNING_KINDS].sort()).toEqual(["jobs_failing", "jobs_stuck", "printer", "server_offline", "server_restarting", "update_failed"]);
    for (const k of WARNING_KINDS) for (const text of [WARNINGS[k].team, WARNINGS[k].school]) expect(text).toMatch(/\.$/);
    for (const k of WARNING_KINDS) expect(WARNINGS[k].solved).toMatch(/^Solved: /);
  });
});

describe("what the team reads", () => {
  it("turns only known facts of the right shape into words", () => {
    const facts = warningFacts({
      servers: 1, failed: 5, printed: 0, stuck: 1, kinds: { timeout: 4, "Report Card.pdf": 2, toString: 1 }, state: "failed",
      last_seen_at: "2026-03-10T11:00:00Z", error: "C:\\Users\\Rivka", judged_at: "Rivka", restarts: -1, printers: "many",
    });
    expect(facts.lines).toEqual([
      "1 print server, none answering", "5 prints failed in 3 hours", "0 prints worked in 3 hours", "1 print stuck for over 30 minutes",
      "The printer took too long (4)", "The last website update failed",
    ]);
    expect(facts.lastSeenAt).toBe("2026-03-10T11:00:00.000Z");
    expect(warningFacts({ printers: 2, needs_paper: 1, paper_jam: 1, cannot_be_reached: 0, failed_jobs: 3 }).lines).toEqual([
      "2 printers in trouble", "1 out of paper", "1 with a paper jam", "3 prints failed because of it",
    ]);
    for (const junk of [null, "text", [1], 3]) expect(warningFacts(junk)).toEqual({ lines: [], lastSeenAt: null });
  });

  it("says who decided, and what Jev cost", () => {
    expect(decidedByText("rule", null)).toBe("A fixed rule");
    expect(decidedByText("jev", "0.830")).toBe("Jev: 83% that a developer is needed");
    expect(decidedByText("unsure", null)).toBe("Not clear, so you were told");
    expect(jevText({ calls: 0, failed: 0, tokens: 0 })).toBe("Jev today: not used.");
    expect(jevText({ calls: 3, failed: 1, tokens: 9000 })).toBe("Jev today: 3 calls, 1 failed, under 1 cent.");
    expect(jevText({ calls: 900, failed: 0, tokens: 2_000_000 })).toBe("Jev today: 900 calls, 0 failed, $0.08.");
  });
});
