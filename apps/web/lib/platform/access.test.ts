import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Who may get into /platform: a team role AND the second sign-in step, both read on the server for this request.
 */

let sessionValue: { userId: string; email: string; profile: { platform_role: string } } | null;
let user: { id: string; factors?: { id: string; factor_type: string; status: string }[] } | null;
let claims: { sub: string; aal?: string } | null;

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user }, error: null }),
      getClaims: async () => ({ data: claims ? { claims } : null, error: null }),
    },
  }),
}));
vi.mock("@/lib/auth/session", async (original) => {
  const real = await original<typeof import("@/lib/auth/session")>();
  return { AuthError: real.AuthError, requireSession: async () => {
    if (!sessionValue) throw new real.AuthError("UNAUTHENTICATED", "Sign-in required");
    return sessionValue;
  } };
});

import { requirePlatformPerson, requirePlatformRole } from "./access";

const factor = { id: "f1", factor_type: "totp", status: "verified" };
const signIn = (role: string, opts: { aal?: string; factors?: (typeof factor)[] } = {}) => {
  sessionValue = { userId: "u1", email: "p@x.test", profile: { platform_role: role } };
  user = { id: "u1", factors: opts.factors ?? [factor] };
  claims = { sub: "u1", aal: opts.aal ?? "aal2" };
};
const code = (p: Promise<unknown>) => p.then(() => "allowed", (e) => (e as { code?: string }).code ?? "error");

beforeEach(() => {
  sessionValue = null;
  user = null;
  claims = null;
});

describe("requirePlatformRole", () => {
  it("refuses a signed-out visitor", async () => {
    expect(await code(requirePlatformRole())).toBe("UNAUTHENTICATED");
  });

  it("refuses an ordinary user (school admins included), even with a second step", async () => {
    signIn("user");
    expect(await code(requirePlatformRole())).toBe("FORBIDDEN");
    expect(await code(requirePlatformPerson())).toBe("FORBIDDEN");
  });

  it.each(["super_admin", "developer", "secretary"])("lets a %s look after the second step", async (role) => {
    signIn(role);
    expect(await code(requirePlatformRole())).toBe("allowed");
  });

  it.each(["super_admin", "developer", "secretary"])("refuses a %s without the second step", async (role) => {
    signIn(role, { aal: "aal1" });
    expect(await code(requirePlatformRole())).toBe("SECOND_STEP_REQUIRED");
    // ...but they may reach the two-step page itself.
    expect(await code(requirePlatformPerson())).toBe("allowed");
  });

  it("only the Owner passes an owner-only check", async () => {
    for (const role of ["developer", "secretary"]) {
      signIn(role);
      expect(await code(requirePlatformRole(["super_admin"]))).toBe("FORBIDDEN");
    }
    signIn("super_admin");
    expect(await code(requirePlatformRole(["super_admin"]))).toBe("allowed");
  });

  it("an old aal2 session stops counting when the authenticator was removed (lost phone)", async () => {
    signIn("super_admin", { factors: [] });
    expect(await code(requirePlatformRole())).toBe("SECOND_STEP_REQUIRED");
    signIn("super_admin", { factors: [{ ...factor, status: "unverified" }] });
    expect(await code(requirePlatformRole())).toBe("SECOND_STEP_REQUIRED");
  });

  it("refuses when the token cannot be checked or belongs to someone else", async () => {
    signIn("super_admin");
    claims = null;
    expect(await code(requirePlatformRole())).toBe("SECOND_STEP_REQUIRED");
    claims = { sub: "someone-else", aal: "aal2" };
    expect(await code(requirePlatformRole())).toBe("SECOND_STEP_REQUIRED");
  });
});
