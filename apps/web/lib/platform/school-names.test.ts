import { describe, expect, it } from "vitest";
import { fakeSupabase, ok } from "@/test/fake-supabase";
import { protectNames } from "./school-names";
import type { SchoolDetail } from "./status";

const school = {
  id: "o1",
  servers: [{ name: "Sara's PC", online: true, version: "0.2.5" }],
  printers: [{ name: "Cohen copier", model: "MZ8500i", state: "Ready" }],
  problems: [{ kind: "Jam", at: "", printer: "Cohen copier" }],
} as unknown as SchoolDetail;

const db = (live: ReturnType<typeof ok> | { data: null; error: { message: string; code?: string } }) =>
  fakeSupabase((c) => {
    if (c.table === "support_live_grant") return live;
    if (c.table === "organization_members") return ok([{ user_id: "u1" }]);
    return ok([{ display_name: "Sara Cohen", email: "sc@x.test" }]);
  }).client as never;

describe("names in the always-visible school summary", () => {
  it("Look only off and no grant: numbers, state and version only", async () => {
    const out = await protectNames(db(ok([])), school);
    expect(JSON.stringify(out)).not.toMatch(/Sara|Cohen|copier|MZ8500i/);
    expect(out.servers[0]).toMatchObject({ name: "Print server 1", online: true, version: "0.2.5" });
    expect(out.printers[0]).toMatchObject({ name: "Printer 1", model: null, state: "Ready" });
    expect(out.problems[0]!.printer).toBe("Printer 1");
  });

  it("Look only on, or a live grant: names with members blanked", async () => {
    const out = await protectNames(db(ok([{ id: null, level: "look" }])), school);
    expect(JSON.stringify(out)).not.toMatch(/Sara|Cohen/);
    expect(out.printers[0]).toMatchObject({ name: "*** copier", model: "MZ8500i" });
    expect(out.problems[0]!.printer).toBe("*** copier");
  });

  it("hides them when access cannot be read", async () => {
    const out = await protectNames(db({ data: null, error: { message: "down" } }), school);
    expect(out.printers[0]!.name).toBe("Printer 1");
  });
});
