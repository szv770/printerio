import { beforeEach, describe, expect, it, vi } from "vitest";
import { failure, fakeSupabase, ok, type FakeCall, type FakeResult } from "@/test/fake-supabase";

/** /apply end to end with a fake database: the switch, the trap, the timing, the limits and what is stored. */
let respond: (call: FakeCall) => FakeResult;
let service: ReturnType<typeof fakeSupabase>;
let ip = "203.0.113.7";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "cf-connecting-ip": ip }) }));
vi.mock("@/lib/supabase/service-role", () => ({ createServiceRoleClient: () => service.client }));
vi.mock("@/lib/env", () => ({ getServiceRoleEnv: () => ({ SUPABASE_SERVICE_ROLE_KEY: "test-key" }) }));

import { submitApplicationAction } from "@/app/apply/actions";
import { formStamp, MAX_AGE_MS, passesBotCheck } from "./bot-check";
import { checkApplication, readApplyValues } from "./form";

const GOOD = {
  schoolName: "  Hill   School ",
  contactName: "Sam Lee",
  email: " Sam@Hill.test ",
  phone: "+1 (555) 010-2030",
  people: "1,200",
  printers: "3",
  note: "Two floors.\nOne copier.",
  agree: "on",
};
const form = (over: Record<string, string> = {}, shownAt = Date.now() - 20_000) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ ...GOOD, shown: formStamp(shownAt), website: "", ...over })) f.set(k, v);
  return f;
};
const open = (call: FakeCall): FakeResult => {
  if (call.table === "platform_settings") return ok({ taking_applications: true });
  if (call.op === "rpc") return ok(true);
  return ok();
};
const inserts = () => service.calls.filter((c) => c.op === "insert");
const limits = () => service.calls.filter((c) => c.op === "rpc").map((c) => c.values as { p_key: string; p_max_count: number; p_window_seconds: number });

beforeEach(() => {
  ip = "203.0.113.7";
  respond = open;
  service = fakeSupabase((c) => respond(c));
});

describe("sending an application", () => {
  it("stores one tidy line and nothing else", async () => {
    expect(await submitApplicationAction({}, form())).toEqual({ sent: true });
    expect(inserts()).toHaveLength(1);
    expect(inserts()[0]).toMatchObject({
      table: "school_applications",
      values: { school_name: "Hill School", contact_name: "Sam Lee", email: "sam@hill.test", people_estimate: 1200, printers_estimate: 3, note: "Two floors.\nOne copier." },
    });
    expect(Object.keys(inserts()[0]!.values as object)).not.toContain("status");
  });

  it("gives the same answer every time and never looks anything up", async () => {
    const first = await submitApplicationAction({}, form());
    const again = await submitApplicationAction({}, form());
    expect(again).toEqual(first);
    expect(service.calls.filter((c) => c.table === "school_applications" && c.op === "select")).toEqual([]);
  });

  it("is refused while applications are off, before the database update, and on a failed read", async () => {
    for (const answer of [ok({ taking_applications: false }), ok(null), failure("no table", "42P01"), failure("down")]) {
      respond = (c) => (c.table === "platform_settings" ? answer : open(c));
      service = fakeSupabase((c) => respond(c));
      expect(await submitApplicationAction({}, form())).toEqual({ closed: true });
      expect(inserts()).toEqual([]);
    }
  });

  it("answers a filled trap field like a success and saves nothing", async () => {
    expect(await submitApplicationAction({}, form({ website: "http://spam.test" }))).toEqual({ sent: true });
    expect(service.calls).toEqual([]);
  });

  it("refuses a form sent too fast, too late or with a made-up stamp", async () => {
    for (const f of [form({}, Date.now()), form({}, Date.now() - MAX_AGE_MS - 1000), form({ shown: `${Date.now() - 20_000}.forged` }), form({ shown: "" })]) {
      const result = await submitApplicationAction({}, f);
      expect(result.sent).toBeUndefined();
      expect(result.error).toBeTruthy();
      expect(result.values?.schoolName).toBe(GOOD.schoolName);
    }
    expect(service.calls).toEqual([]);
  });

  it("counts per visitor and per day, keyed by a hash and never the address", async () => {
    await submitApplicationAction({}, form());
    expect(limits().map((l) => [l.p_max_count, l.p_window_seconds])).toEqual([[3, 86400], [50, 86400]]);
    expect(limits()[0]!.p_key).toMatch(/^apply:visitor:[0-9a-f]{32}$/);
    expect(JSON.stringify(service.calls)).not.toContain(ip);
  });

  it("saves nothing over a limit, or when it cannot count", async () => {
    for (const answer of [ok(false), failure("down")]) {
      respond = (c) => (c.op === "rpc" ? answer : open(c));
      service = fakeSupabase((c) => respond(c));
      expect((await submitApplicationAction({}, form())).error).toBeTruthy();
      expect(inserts()).toEqual([]);
    }
  });

  it("does not spend a try on a form with mistakes", async () => {
    const result = await submitApplicationAction({}, form({ email: "nope" }));
    expect(result.errors?.email).toBeTruthy();
    expect(limits()).toEqual([]);
  });

  it("never shows the database's words", async () => {
    respond = (c) => (c.op === "insert" ? failure("violates check constraint school_applications_x") : open(c));
    expect((await submitApplicationAction({}, form())).error).toBe("We could not save this just now. Try again in a few minutes.");
  });
});

describe("the fields", () => {
  const check = (over: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ ...GOOD, ...over })) f.set(k, v);
    return checkApplication(readApplyValues(f));
  };
  it.each([
    ["schoolName", ""],
    ["schoolName", "x".repeat(121)],
    ["contactName", "x".repeat(101)],
    ["email", "a b@c.de"],
    ["email", `${"a".repeat(250)}@x.test`],
    ["phone", "call me"],
    ["people", "0"],
    ["people", "100001"],
    ["people", "many"],
    ["printers", "1001"],
    ["note", "x".repeat(1001)],
  ])("refuses %s = %s", (name, value) => {
    const result = check({ [name]: value });
    expect(result.ok).toBe(false);
    expect(Object.keys((result as { errors: object }).errors)).toEqual([name]);
  });

  it("needs the box ticked, and phone and note may be empty", () => {
    expect(check({ agree: "" })).toMatchObject({ ok: false, errors: { agree: expect.any(String) } });
    expect(check({ phone: "", note: "" })).toMatchObject({ ok: true, application: { phone: null, note: null } });
  });

  it("accepts a stamp that is old enough", async () => {
    expect(await passesBotCheck(form({}, Date.now() - 4000))).toBe("ok");
  });
});
