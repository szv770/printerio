import { beforeEach, describe, expect, it, vi } from "vitest";

class RedirectSignal extends Error {
  constructor(public readonly to: string) {
    super(`redirect:${to}`);
  }
}
const session = { userId: "u1", profile: { display_name: "Dana Kaplan" }, membership: { organization_id: "org1", role: "staff", department: null } as unknown };
let authed = true;
vi.mock("@/lib/auth/session", () => ({
  requireSessionOrRedirect: async () => {
    if (!authed) throw new RedirectSignal("/login");
    return session;
  },
}));
const supabase = { marker: "user-client" };
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => supabase }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

let baseDomain: string | null = "szvtech.org";
vi.mock("@/lib/env", () => ({ getGatewayEnv: () => ({ sharedSecret: null, baseDomain }) }));

const serviceClient = { marker: "service-client" };
vi.mock("@/lib/supabase/service-role", () => ({ createServiceRoleClient: () => serviceClient }));

const createDevice = vi.fn();
const listDevicesForMember = vi.fn();
const deleteDevice = vi.fn();
const revokeDevice = vi.fn();
const reportIssue = vi.fn();
vi.mock("@/lib/devices/devices", () => ({
  createDevice: (...a: unknown[]) => createDevice(...a),
  listDevicesForMember: (...a: unknown[]) => listDevicesForMember(...a),
  revokeDevice: (...a: unknown[]) => revokeDevice(...a),
  deleteDevice: (...a: unknown[]) => deleteDevice(...a),
  reportIssue: (...a: unknown[]) => reportIssue(...a),
}));

import { addDeviceAction, deleteDeviceAction, reportIssueAction, revokeDeviceAction, startOverAction } from "./actions";

const fd = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};

beforeEach(() => {
  createDevice.mockReset();
  listDevicesForMember.mockReset();
  listDevicesForMember.mockResolvedValue([]);
  revokeDevice.mockReset();
  deleteDevice.mockReset();
  reportIssue.mockReset();
  authed = true;
  baseDomain = "szvtech.org";
  session.membership = { organization_id: "org1", role: "staff", department: null };
});

describe("addDeviceAction", () => {
  it("rejects unauthenticated callers", async () => {
    authed = false;
    await expect(addDeviceAction({}, fd({ name: "Pixel", deviceType: "android" }))).rejects.toMatchObject({ to: "/login" });
    expect(createDevice).not.toHaveBeenCalled();
  });

  const made = (name: string) => ({ ok: true, device: { id: "d1", name, device_type: "iphone" }, token: "rawtoken", hostname: "u-rawtoken.szvtech.org" });

  it("needs no name: it is made from the person and the kind, numbered when taken", async () => {
    createDevice.mockImplementation(async (_c: unknown, input: { name: string }) => made(input.name));
    await addDeviceAction({}, fd({ deviceType: "iphone" }));
    expect(createDevice.mock.calls[0]![0]).toBe(supabase);
    expect(createDevice.mock.calls[0]![1]).toMatchObject({ name: "Dana's iPhone", deviceType: "iphone", userId: "u1", organizationId: "org1" });
    listDevicesForMember.mockResolvedValue([
      { name: "Dana's iPhone", revoked_at: null },
      { name: "Dana's iPhone 2", revoked_at: "2026-01-01" },
    ]);
    const res = await addDeviceAction({}, fd({ deviceType: "iphone" }));
    expect(res.created).toEqual({ deviceId: "d1", name: "Dana's iPhone 2", deviceType: "iphone", hostname: "u-rawtoken.szvtech.org" });
    await addDeviceAction({}, fd({ deviceType: "iphone", ipad: "1" }));
    expect(createDevice.mock.calls[2]![1].name).toBe("Dana's iPad");
  });

  it("refuses an unknown kind and passes on the createDevice error", async () => {
    expect((await addDeviceAction({}, fd({ deviceType: "toaster" }))).error).toMatch(/kind of device/);
    expect(createDevice).not.toHaveBeenCalled();
    createDevice.mockResolvedValue({ ok: false, error: "Ask your administrator." });
    expect(await addDeviceAction({}, fd({ deviceType: "android" }))).toEqual({ error: "Ask your administrator." });
  });

  it("errors when the member has no organization", async () => {
    session.membership = null;
    expect((await addDeviceAction({}, fd({ deviceType: "android" }))).error).toMatch(/organization/);
    expect(createDevice).not.toHaveBeenCalled();
  });
});

describe("startOverAction", () => {
  const old = { id: "d0", name: "Dana's computer", device_type: "windows", revoked_at: null };

  it("turns the old code off, then makes a new one for the same kind", async () => {
    listDevicesForMember.mockResolvedValueOnce([old]).mockResolvedValue([]);
    const order: string[] = [];
    revokeDevice.mockImplementation(async () => (order.push("off"), { ok: true }));
    createDevice.mockImplementation(async () => (order.push("new"), { ok: true, device: { id: "d1", name: "Dana's computer", device_type: "windows" }, token: "t", hostname: "u-t.szvtech.org" }));
    const res = await startOverAction({}, fd({ deviceId: "d0" }));
    expect(order).toEqual(["off", "new"]);
    expect(revokeDevice).toHaveBeenCalledWith(supabase, { deviceId: "d0", organizationId: "org1", userId: "u1" });
    expect(createDevice.mock.calls[0]![1]).toMatchObject({ name: "Dana's computer", deviceType: "windows" });
    expect(res.created?.deviceId).toBe("d1");
  });

  it("makes nothing for a device that is not theirs, or when turning off fails", async () => {
    listDevicesForMember.mockResolvedValue([old]);
    expect((await startOverAction({}, fd({ deviceId: "other" }))).error).toBe("Device not found.");
    revokeDevice.mockResolvedValue({ ok: false, error: "Could not turn this device off. Try again." });
    expect((await startOverAction({}, fd({ deviceId: "d0" }))).error).toMatch(/turn this device off/);
    expect(createDevice).not.toHaveBeenCalled();
  });
});

describe("revokeDeviceAction", () => {
  it("rejects unauthenticated callers", async () => {
    authed = false;
    await expect(revokeDeviceAction({}, fd({ deviceId: "d1" }))).rejects.toMatchObject({ to: "/login" });
    expect(revokeDevice).not.toHaveBeenCalled();
  });

  it("revokes only as the signed-in member (never asAdmin)", async () => {
    revokeDevice.mockResolvedValue({ ok: true });
    const res = await revokeDeviceAction({}, fd({ deviceId: "d1" }));
    expect(revokeDevice).toHaveBeenCalledWith(supabase, { deviceId: "d1", organizationId: "org1", userId: "u1" });
    expect(res).toEqual({ revokedId: "d1" });
  });

  it("returns an error when the device is not theirs", async () => {
    revokeDevice.mockResolvedValue({ ok: false, error: "Device not found." });
    expect(await revokeDeviceAction({}, fd({ deviceId: "other" }))).toEqual({ error: "Device not found." });
  });

  it("requires a device id", async () => {
    const res = await revokeDeviceAction({}, fd({}));
    expect(res.error).toBeTruthy();
    expect(revokeDevice).not.toHaveBeenCalled();
  });
});

describe("reportIssueAction", () => {
  it("rejects unauthenticated callers", async () => {
    authed = false;
    await expect(reportIssueAction({}, fd({ deviceId: "d1", kind: "other" }))).rejects.toMatchObject({ to: "/login" });
    expect(reportIssue).not.toHaveBeenCalled();
  });
  it("reports with the member's own client, id and org", async () => {
    reportIssue.mockResolvedValue({ ok: true });
    const res = await reportIssueAction({}, fd({ deviceId: "d1", kind: "nothing_prints", note: "hm" }));
    expect(reportIssue).toHaveBeenCalledWith(supabase, { deviceId: "d1", userId: "u1", organizationId: "org1", kind: "nothing_prints", note: "hm" });
    expect(res).toEqual({ reportedId: "d1" });
  });
  it("returns inline errors and field errors", async () => {
    reportIssue.mockResolvedValue({ ok: false, error: "Choose what went wrong.", field: "kind" });
    expect(await reportIssueAction({}, fd({ deviceId: "d1", kind: "" }))).toEqual({ error: "Choose what went wrong.", fieldErrors: { kind: "Choose what went wrong." } });
  });
  it("requires a device id and an organization", async () => {
    expect((await reportIssueAction({}, fd({ kind: "other" }))).error).toBeTruthy();
    session.membership = null;
    expect((await reportIssueAction({}, fd({ deviceId: "d1", kind: "other" }))).error).toBeTruthy();
    expect(reportIssue).not.toHaveBeenCalled();
  });
});

describe("deleteDeviceAction", () => {
  it("rejects unauthenticated callers", async () => {
    authed = false;
    await expect(deleteDeviceAction({}, fd({ deviceId: "d1" }))).rejects.toMatchObject({ to: "/login" });
    expect(deleteDevice).not.toHaveBeenCalled();
  });

  it("deletes through the service-role client, scoped to the signed-in member (never asAdmin)", async () => {
    deleteDevice.mockResolvedValue({ ok: true });
    const res = await deleteDeviceAction({}, fd({ deviceId: "d1" }));
    expect(deleteDevice).toHaveBeenCalledWith(serviceClient, { deviceId: "d1", organizationId: "org1", userId: "u1" });
    expect(res).toEqual({ deletedId: "d1" });
  });

  it("returns an error when the device is not theirs", async () => {
    deleteDevice.mockResolvedValue({ ok: false, error: "Device not found." });
    expect(await deleteDeviceAction({}, fd({ deviceId: "other" }))).toEqual({ error: "Device not found." });
  });

  it("requires a device id and an organization", async () => {
    expect((await deleteDeviceAction({}, fd({}))).error).toBeTruthy();
    session.membership = null;
    expect((await deleteDeviceAction({}, fd({ deviceId: "d1" }))).error).toBeTruthy();
    expect(deleteDevice).not.toHaveBeenCalled();
  });
});
