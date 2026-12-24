import { beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.fn();
vi.mock("@/lib/auth/session", () => ({ requireSessionOrRedirect: () => session() }));
const eq = vi.fn();
const update = vi.fn((_row: unknown) => ({ eq }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: () => ({ update }) }) }));
vi.mock("@/lib/supabase/service-role", () => ({ createServiceRoleClient: () => ({}) }));
const ensure = vi.fn();
vi.mock("@/lib/jobs/ensure-user-code", () => ({ ensureMemberUserCode: (...a: unknown[]) => ensure(...a) }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn() } }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));

import { saveWelcomeNameAction } from "./actions";

const save = (displayName: string) => {
  const f = new FormData();
  f.set("displayName", displayName);
  return saveWelcomeNameAction({}, f);
};

beforeEach(() => {
  vi.clearAllMocks();
  eq.mockResolvedValue({ error: null });
  ensure.mockResolvedValue("ML");
  session.mockResolvedValue({ userId: "u1", email: "x9@school.org", membership: { organization_id: "o1", user_code: null } });
});

describe("saveWelcomeNameAction", () => {
  it("saves the name on the person's own row, makes the code from that name, and carries on", async () => {
    await expect(save(" Mendel  Levi ")).rejects.toThrow("REDIRECT:/go");
    expect(update).toHaveBeenCalledWith({ display_name: "Mendel Levi" });
    expect(eq).toHaveBeenCalledWith("id", "u1");
    expect(ensure).toHaveBeenCalledWith(expect.anything(), { organizationId: "o1", userId: "u1", displayName: "Mendel Levi", email: "x9@school.org" });
  });
  it("refuses a bad name without saving", async () => {
    expect((await save("x@y.org")).error).toMatch(/not your email/);
    expect(update).not.toHaveBeenCalled();
  });
  it("never changes someone who already has a code", async () => {
    session.mockResolvedValue({ userId: "u1", email: "a@b.org", membership: { organization_id: "o1", user_code: "ZZ" } });
    await expect(save("New Name")).rejects.toThrow("REDIRECT:/go");
    expect(update).not.toHaveBeenCalled();
  });
  it("does not continue when the code could not be made", async () => {
    ensure.mockRejectedValue(new Error("db"));
    expect((await save("Mendel Levi")).error).toBeTruthy();
  });
});
