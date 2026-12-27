import { describe, expect, it, vi } from "vitest";
import { failure, fakeSupabase, ok } from "@/test/fake-supabase";
import { loadAdminWarningRows } from "@/lib/health/admin-rows";
import { loadOpenTeamProblems, loadSchoolWarnings, loadWatch } from "./warnings";

vi.mock("@/lib/logger", () => ({ logger: { error: () => undefined } }));

const now = new Date("2026-03-10T12:00:00Z");
const missing = () => failure("no such table", "PGRST205");

describe("early warnings before migration 0069, and when the school says no", () => {
  it("a missing table hides the feature everywhere, never an error", async () => {
    const db = fakeSupabase(() => missing()).client as never;
    expect(await loadWatch(db, now)).toEqual({ state: "off" });
    expect(await loadSchoolWarnings(db, "s1", now)).toEqual({ state: "off" });
    expect(await loadOpenTeamProblems(db, [])).toEqual({});
    expect(await loadAdminWarningRows(db, "s1", now)).toEqual([]);
  });

  it("Look only off, or paused: the school's warnings are not shown", async () => {
    const db = (off: boolean) =>
      fakeSupabase((c) =>
        c.table === "support_settings"
          ? ok(off ? (c.single ? { look_enabled: false } : [{ organization_id: "s1" }]) : null)
          : c.table === "health_problems"
            ? ok([{ id: "p1", organization_id: "s1", kind: "printer", audience: "team" }])
            : ok(null),
      ).client as never;
    expect(await loadSchoolWarnings(db(true), "s1", now)).toEqual({ state: "hidden" });
    expect(await loadOpenTeamProblems(db(true), [])).toEqual({});
    expect(await loadOpenTeamProblems(db(false), ["s1"])).toEqual({});
    expect(await loadOpenTeamProblems(db(false), [])).toEqual({ s1: ["Printer needs someone"] });
    expect(await loadAdminWarningRows(db(true), "s1", now)).toEqual([]);
  });

  it("counts Jev only for today", async () => {
    const db = (day: string) =>
      fakeSupabase(() => ok({ last_run_at: null, jev_day: day, jev_calls: 4, jev_tokens: 100, jev_failed: 1 })).client as never;
    expect(await loadWatch(db("2026-03-10"), now)).toMatchObject({ jev: { calls: 4, failed: 1, tokens: 100 } });
    expect(await loadWatch(db("2026-03-09"), now)).toMatchObject({ jev: { calls: 0, failed: 0, tokens: 0 } });
  });
});
