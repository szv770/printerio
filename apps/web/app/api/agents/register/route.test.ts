import { describe, expect, it, vi } from "vitest";

const rpc = vi.fn().mockResolvedValue({ data: false, error: null });
vi.mock("@/lib/supabase/service-role", () => ({ createServiceRoleClient: () => ({ rpc }) }));

import { POST } from "./route";

const register = (headers: Record<string, string>) =>
  POST(new Request("http://localhost/api/agents/register", { method: "POST", headers, body: JSON.stringify({ enrollmentCode: "x" }) }));

describe("agent registration rate limit", () => {
  it("keys on cf-connecting-ip, not on headers the visitor writes", async () => {
    const res = await register({ "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": "9.9.9.9", "x-vercel-forwarded-for": "8.8.8.8" });
    expect(res.status).toBe(429);
    expect(rpc.mock.calls.at(-1)![1]).toMatchObject({ p_key: "agent_register:203.0.113.7", p_max_count: 10 });
  });
  it("shares one bucket with a higher ceiling without it (agent on the same computer, local development)", async () => {
    await register({ "x-forwarded-for": "9.9.9.9" });
    expect(rpc.mock.calls.at(-1)![1]).toMatchObject({ p_key: "agent_register:unknown", p_max_count: 100 });
  });
});
