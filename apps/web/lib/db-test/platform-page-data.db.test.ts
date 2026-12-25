import { describe, it, expect, beforeAll } from "vitest";
import { IDS, createFixture, type Fixture } from "./tenant-isolation/fixture";
import { loadOverview, loadSchool, type PlatformReader } from "@/lib/platform/status";

/**
 * The privacy promise of the dashboard, checked on the DATA the two pages receive (not only on what they show):
 * no document, file name, job number, student or member name or email, and no raw error text. The loaders run
 * against the real migrations, on a school whose rows are full of things that must not travel.
 */

let fx: Fixture;
let reader: PlatformReader;
const NOW = new Date();
const POISON = [
  "Rivka Secretname", "rivka.secret@school.test", "Chana Student", "Report Card for Mendy.pdf", "Mendy", "JOB-SECRET-1",
  "C:\\Users\\Rivka", "DESKTOP-RIVKA", "10.1.2.3", "raw socket text", "Cohen Room 3", "TK-SECRET-SUPPLY",
];

beforeAll(async () => {
  fx = await createFixture();
  const A = IDS.A;
  // Seeding only: the profile and job triggers would refuse (or re-stamp) these direct edits.
  await fx.pg.exec(`alter table profiles disable trigger user; alter table print_jobs disable trigger user`);
  await fx.admin(`update profiles set display_name = 'Rivka Secretname', email = 'rivka.secret@school.test' where id = $1`, [A.users.admin]);
  await fx.admin(`update profiles set display_name = 'Chana Student' where id = $1`, [A.users.member]);
  await fx.admin(
    `update print_jobs set original_file_name = 'Report Card for Mendy.pdf', job_number = 'JOB-SECRET-1', status = 'failed',
       error_message = 'queue ''Cohen Room 3'' not found while printing Report Card for Mendy.pdf' where id = $1`,
    [A.jobMember],
  );
  await fx.admin(`update print_jobs set status = 'approved', original_file_name = 'Mendy.pdf', error_message = 'raw socket text Mendy' where id = $1`, [A.jobApprover]);
  await fx.admin(`update print_jobs set updated_at = now() where id = $1`, [A.jobMember]);
  await fx.admin(`update print_jobs set updated_at = now() - interval '2 hours' where id = $1`, [A.jobApprover]);
  await fx.pg.exec(`alter table profiles enable trigger user; alter table print_jobs enable trigger user`);
  await fx.admin(
    `update agents set hostname = 'DESKTOP-RIVKA', ip_addresses = array['10.1.2.3'], last_seen_at = now(), version = 'Mendy', status = 'active',
       web_update_status = '{"state":"failed","message":"C:\\\\Users\\\\Rivka\\\\update.log","at":"2026-12-24T10:00:00Z"}' where id = $1`,
    [A.agent],
  );
  await fx.admin(
    `update printers set status = 'error', status_code = 42001, status_detail = 'raw socket text Mendy', last_status_at = now(), supplies_at = now(),
       supplies = '{"trays":[],"supplies":[{"name":"TK-SECRET-SUPPLY","level":"empty","percent":0}]}' where id = $1`,
    [A.printer],
  );

  // The loaders only use rpc(), so this stands in for the service-role client.
  reader = {
    async rpc(fn, args) {
      const d = args.p_now;
      const rows =
        fn === "platform_school_overview"
          ? await fx.db.as("service_role", null, `select * from public.platform_school_overview($1)`, [d])
          : await fx.db.as<{ d: unknown }>("service_role", null, `select public.platform_school_detail($1, $2) as d`, [args.p_organization_id, d]);
      // PostgREST sends JSON: dates become text, bigint becomes a number.
      const data = JSON.parse(JSON.stringify(rows, (_k, v) => (typeof v === "bigint" ? Number(v) : v)));
      return { data: fn === "platform_school_overview" ? data : data[0].d, error: null };
    },
  };
}, 120_000);

const clean = (data: unknown) => {
  const text = JSON.stringify(data);
  for (const p of [...POISON, IDS.A.users.admin, IDS.A.users.member, IDS.A.users.approver, IDS.A.jobMember, IDS.A.jobApprover]) {
    expect(text, `must not contain ${p}`).not.toContain(p);
  }
  expect(text).not.toContain("@");
};

describe("dashboard page data", () => {
  it("All schools: trouble first, counted by the database, nothing private", async () => {
    const result = await loadOverview(reader, NOW);
    if (result.state !== "ok") throw new Error(result.state);
    clean(result);
    // No print server or printer is named on this page, so there is nothing to hide when a school turns Look only off.
    const named = await fx.admin<{ name: string }>(`select name from agents union all select name from printers`);
    expect(named.length).toBeGreaterThan(0);
    for (const { name } of named) expect(JSON.stringify(result)).not.toContain(`"${name}"`);
    expect(result.schools.map((s) => s.name).sort()).toEqual(["School A", "School B"]);
    const a = result.schools.find((s) => s.name === "School A")!;
    expect(a.health.level).not.toBe("green");
    expect(a.failedToday).toBe(1);
    expect(a.stuck).toBe(1);
    expect(a.versions).toEqual([]);
    expect(a.lastWebUpdate).toEqual({ state: "failed", at: "2026-12-24T10:00:00.000Z" });
    expect(a.printerProblems).toBe(1);
  });

  it("One school: servers, printers and problems by kind and time, nothing private", async () => {
    const result = await loadSchool(reader, IDS.A.org, NOW);
    if (result.state !== "ok") throw new Error(result.state);
    clean(result);
    expect(result.school.problems.map((p) => p.kind).sort()).toEqual(["Printer queue not found on the print computer", "Stuck: waiting for the print server"]);
    for (const p of result.school.problems) expect(Date.parse(p.at)).not.toBeNaN();
    expect(result.school.printers.some((p) => p.troubles.includes("Paper jam"))).toBe(true);
    expect(result.school.servers.length).toBeGreaterThan(0);
  });

  it("an unknown school, and a database without migration 0066", async () => {
    expect((await loadSchool(reader, "cccccccc-0000-4000-8000-000000000001", NOW)).state).toBe("not-found");
    expect((await loadSchool(reader, "not-a-uuid", NOW)).state).toBe("not-found");
    const old: PlatformReader = { rpc: async () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function" } }) };
    expect((await loadOverview(old, NOW)).state).toBe("needs-update");
    expect((await loadSchool(old, IDS.A.org, NOW)).state).toBe("needs-update");
    const broken: PlatformReader = { rpc: async () => ({ data: null, error: { code: "57014", message: "secret detail" } }) };
    expect(await loadOverview(broken, NOW)).toEqual({ state: "error" });
  });
});
