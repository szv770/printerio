import { describe, it, expect, beforeAll } from "vitest";
import { createDb, type Db } from "./harness";

// Migration 0058: restricted printers (the Shluchim office printer) and their per-printer managers, enforced by RLS.
let db: Db;
const ORG = "00000000-0000-0000-0000-00000000e001";
const ADMIN = "00000000-0000-0000-0000-00000000e0a1";
const MANAGER = "00000000-0000-0000-0000-00000000e0a2";
const ALLOWED = "00000000-0000-0000-0000-00000000e0a3";
const OTHER = "00000000-0000-0000-0000-00000000e0a4";
const OUTSIDER = "00000000-0000-0000-0000-00000000e0a5";
const AGENT = "00000000-0000-0000-0000-00000000e0b1";
const MAIN = "00000000-0000-0000-0000-00000000e0c1";
const PAID = "00000000-0000-0000-0000-00000000e0c2";

const visiblePrinters = async (uid: string) =>
  (await db.as<{ id: string }>("authenticated", uid, `select id from printers order by name`)).map((r) => r.id);
const visibleProfiles = async (uid: string) =>
  (await db.as<{ printer_id: string }>("authenticated", uid, `select printer_id from printer_profiles order by key`)).map((r) => r.printer_id);
const add = (actor: string, printer: string, user: string, role = "member") =>
  db.as("authenticated", actor, `insert into printer_access (printer_id, organization_id, user_id, role) values ($1,$2,$3,$4)`, [printer, ORG, user, role]);

beforeAll(async () => {
  db = await createDb();
  await db.admin(`insert into organizations (id, name, slug) values ($1,'School','school')`, [ORG]);
  for (const [id, role] of [
    [ADMIN, "org_admin"],
    [MANAGER, "student"],
    [ALLOWED, "student"],
    [OTHER, "student"],
  ] as const) {
    await db.admin(`insert into auth.users (id, email, email_confirmed_at) values ($1,$2,now())`, [id, `${id.slice(-3)}@school.test`]);
    await db.admin(`insert into organization_members (user_id, organization_id, role) values ($1,$2,$3)`, [id, ORG, role]);
  }
  await db.admin(`insert into auth.users (id, email, email_confirmed_at) values ($1,'out@else.test',now())`, [OUTSIDER]);
  await db.admin(`insert into agents (id, organization_id, name, status, device_secret_hash, enrollment_code) values ($1,$2,'PC','active','h','ENR1')`, [AGENT, ORG]);
  await db.admin(`insert into printers (id, organization_id, name) values ($1,$2,'A main')`, [MAIN, ORG]);
  await db.admin(`insert into printers (id, organization_id, name, restricted) values ($1,$2,'B Shluchim office printer', true)`, [PAID, ORG]);
  await db.admin(`insert into printer_profiles (printer_id, agent_id, key, label, output_mode, raw_host) values ($1,$2,'a','A','raw','10.0.0.1')`, [MAIN, AGENT]);
  await db.admin(`insert into printer_profiles (printer_id, agent_id, key, label, output_mode, raw_host) values ($1,$2,'b','B','raw','192.168.100.169')`, [PAID, AGENT]);
  await db.admin(`insert into printer_access (printer_id, organization_id, user_id, role) values ($1,$2,$3,'manager')`, [PAID, ORG, MANAGER]);
  await db.admin(`insert into printer_access (printer_id, organization_id, user_id) values ($1,$2,$3)`, [PAID, ORG, ALLOWED]);
}, 120_000);

describe("a restricted printer", () => {
  it("is visible (with its profile) only to listed members, its managers and org admins", async () => {
    expect(await visiblePrinters(OTHER)).toEqual([MAIN]);
    expect(await visibleProfiles(OTHER)).toEqual([MAIN]);
    for (const uid of [ALLOWED, MANAGER, ADMIN]) {
      expect(await visiblePrinters(uid)).toEqual([MAIN, PAID]);
      expect(await visibleProfiles(uid)).toEqual([MAIN, PAID]);
    }
  });

  it("an ordinary member cannot list themselves", async () => {
    await expect(add(OTHER, PAID, OTHER)).rejects.toThrow();
  });

  it("a manager adds and removes plain members of THAT printer only, never managers, never outsiders", async () => {
    await add(MANAGER, PAID, OTHER);
    expect(await visiblePrinters(OTHER)).toEqual([MAIN, PAID]);
    await db.as("authenticated", MANAGER, `delete from printer_access where printer_id=$1 and user_id=$2`, [PAID, OTHER]);
    expect(await visiblePrinters(OTHER)).toEqual([MAIN]);
    await expect(add(MANAGER, PAID, OTHER, "manager")).rejects.toThrow();
    await expect(add(MANAGER, MAIN, OTHER)).rejects.toThrow();
    await expect(add(MANAGER, PAID, OUTSIDER)).rejects.toThrow();
    // A manager cannot remove another manager (nothing is deleted, no error: RLS just hides the row from the delete).
    await db.admin(`insert into printer_access (printer_id, organization_id, user_id, role) values ($1,$2,$3,'manager')`, [PAID, ORG, OTHER]);
    await db.as("authenticated", MANAGER, `delete from printer_access where printer_id=$1 and user_id=$2`, [PAID, OTHER]);
    expect(await db.admin(`select 1 from printer_access where printer_id=$1 and user_id=$2`, [PAID, OTHER])).toHaveLength(1);
    await db.admin(`delete from printer_access where printer_id=$1 and user_id=$2`, [PAID, OTHER]);
  });

  it("a listed member sees only their own row; the manager and admin see the list", async () => {
    expect(await db.as("authenticated", ALLOWED, `select user_id from printer_access`)).toEqual([{ user_id: ALLOWED }]);
    expect(await db.as("authenticated", MANAGER, `select user_id from printer_access`)).toHaveLength(2);
    expect(await db.as("authenticated", ADMIN, `select user_id from printer_access`)).toHaveLength(2);
  });

  it("an admin makes managers; a non-admin cannot mark a printer restricted or unrestricted", async () => {
    await add(ADMIN, PAID, OTHER, "manager");
    await db.admin(`delete from printer_access where printer_id=$1 and user_id=$2`, [PAID, OTHER]);
    await db.as("authenticated", MANAGER, `update printers set restricted=false where id=$1`, [PAID]);
    expect(await db.admin<{ restricted: boolean }>(`select restricted from printers where id=$1`, [PAID])).toEqual([{ restricted: true }]);
  });
});
