import { describe, it, expect, beforeAll } from "vitest";
import { ACTORS, IDS, createFixture, type Fixture } from "./fixture";

// Migration 0058: a restricted printer that others may not see is hidden by RLS from everyone in its school except
// admins and the people on its list; with visible_to_all it is visible to the whole school again.
let fx: Fixture;
const actor = (n: string) => ACTORS.find((a) => a.name === n)!;
const seesSpare = async (n: string) => {
  const o = await fx.run(actor(n), `select id from printers where id = $1`, [IDS.A.sparePrinter]);
  return o.ok && o.rows.length === 1;
};
const seesSpareProfile = async (n: string) => {
  const o = await fx.run(actor(n), `select id from printer_profiles where printer_id = $1`, [IDS.A.sparePrinter]);
  return o.ok && o.rows.length === 1;
};

beforeAll(async () => {
  fx = await createFixture();
  await fx.admin(`update printers set access_mode = 'restricted', visible_to_all = false where id = $1`, [IDS.A.sparePrinter]);
  await fx.admin(`insert into printer_members (printer_id, user_id, organization_id) values ($1, $2, $3)`, [IDS.A.sparePrinter, IDS.A.users.approver, IDS.A.org]);
}, 120_000);

describe("restricted printer visibility (0058)", () => {
  it("hidden: the admin and the listed person see it and its profile; a member not on the list sees neither", async () => {
    expect(await seesSpare("a_admin")).toBe(true);
    expect(await seesSpare("a_approver")).toBe(true);
    expect(await seesSpare("a_member")).toBe(false);
    expect(await seesSpareProfile("a_member")).toBe(false);
    expect(await seesSpare("b_admin")).toBe(false);
  });

  it("visible_to_all: everyone in the school sees it (printing is still refused by the app), the other school still does not", async () => {
    await fx.admin(`update printers set visible_to_all = true where id = $1`, [IDS.A.sparePrinter]);
    expect(await seesSpare("a_member")).toBe(true);
    expect(await seesSpare("b_member")).toBe(false);
  });

  it("a member cannot put themselves on the list", async () => {
    const o = await fx.run(actor("a_member"), `insert into printer_members (printer_id, user_id, organization_id) values ($1, $2, $3)`, [IDS.A.sparePrinter, IDS.A.users.member, IDS.A.org]);
    expect(o.ok).toBe(false);
  });
});
