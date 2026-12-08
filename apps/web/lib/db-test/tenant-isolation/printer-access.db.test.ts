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

// Migration 0060: tray levels (written by the agent with the service role) and admin tray names. Members read them with the
// printer; only the school's admins may change them; the shape checks hold.
describe("printer supplies and tray names (0060)", () => {
  it("a member reads them but cannot change them; the school's admin can name a tray", async () => {
    await fx.admin(`update printers set supplies = '{"trays":[{"key":"2","printerName":"Cassette 2","level":"empty","percent":0,"mediaName":null}],"supplies":[]}', supplies_at = now() where id = $1`, [IDS.A.printer]);
    const read = await fx.run(actor("a_member"), `select supplies, tray_labels from printers where id = $1`, [IDS.A.printer]);
    expect(read.ok && read.rows.length).toBe(1);
    const memberWrite = await fx.run(actor("a_member"), `update printers set tray_labels = '{"2":"Mine"}', supplies = null where id = $1`, [IDS.A.printer]);
    expect(memberWrite.ok ? memberWrite.affected : 0).toBe(0);
    const otherAdmin = await fx.run(actor("b_admin"), `update printers set tray_labels = '{"2":"Theirs"}' where id = $1`, [IDS.A.printer]);
    expect(otherAdmin.ok ? otherAdmin.affected : 0).toBe(0);
    const adminWrite = await fx.run(actor("a_admin"), `update printers set tray_labels = '{"2":"Ledger (11x17)"}' where id = $1`, [IDS.A.printer]);
    expect(adminWrite.ok && adminWrite.affected).toBe(1);
  });

  it("the shape checks refuse a non-object tray_labels and a supplies value without arrays", async () => {
    await expect(fx.admin(`update printers set tray_labels = '[]' where id = $1`, [IDS.A.printer])).rejects.toThrow();
    await expect(fx.admin(`update printers set supplies = '{"trays":"x"}' where id = $1`, [IDS.A.printer])).rejects.toThrow();
    await expect(fx.admin(`update printers set supplies = '"text"' where id = $1`, [IDS.A.printer])).rejects.toThrow();
  });
});
