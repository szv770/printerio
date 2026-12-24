import { describe, expect, it, vi } from "vitest";

/** The Agent reads 404 / 401 as "do not print", so a database outage must answer 5xx. */
vi.mock("@/lib/agent-auth", () => ({ authenticateAgentRequest: async () => ({ id: "agent1", organizationId: "org1", paused: false }) }));
const down = { data: null, error: { code: "57P01", message: "terminating connection" } };
const q: Record<string, unknown> = { select: () => q, eq: () => q, maybeSingle: async () => down };
vi.mock("@/lib/supabase/service-role", () => ({ createServiceRoleClient: () => ({ from: () => q }) }));

import { POST as claim } from "./[jobId]/claim/route";
import { GET as downloadUrl } from "./[jobId]/download-url/route";
import { POST as release } from "./[jobId]/release/route";
import { POST as status } from "./[jobId]/status/route";

const ctx = { params: Promise.resolve({ jobId: "j1" }) };
const post = (body: unknown) => new Request("http://x", { method: "POST", body: JSON.stringify(body) });

describe("agent job routes when the database cannot be read", () => {
  it.each([
    ["claim", () => claim(post({}), ctx)],
    ["download-url", () => downloadUrl(new Request("http://x/a?keepClaimed=1"), ctx)],
    ["release", () => release(post({ kind: "unknown" }), ctx)],
    ["status", () => status(post({ status: "printing" }), ctx)],
    ["sending", () => status(post({ status: "sending" }), ctx)],
  ])("%s answers 500, not 404", async (_name, call) => {
    const res = await call();
    expect(res.status).toBe(500);
    expect((await res.json()).error.code).toBe("internal_error");
  });
});
