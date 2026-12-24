import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/agent-auth", () => ({ authenticateAgentRequest: async () => ({ id: "agent1", organizationId: "org1", paused: false }) }));

let retry: { data: { id: string } | null; error: unknown };
const filters: Array<[string, unknown]> = [];

const service = {
  from(table: string) {
    const rows: Record<string, unknown> = {
      print_jobs: { id: "j1", organization_id: "org1", printer_profile_id: "p1" },
      printer_profiles: { agent_id: "agent1" },
      organization_settings: { job_lease_minutes: 10 },
    };
    const q: Record<string, unknown> = {
      select: () => q,
      update: () => q,
      insert: async () => ({ error: null }),
      eq: (k: string, v: unknown) => (table === "print_job_events" && filters.push([k, v]), q),
      or: () => q,
      order: () => q,
      limit: () => q,
      maybeSingle: async () => (table === "print_job_events" ? retry : { data: rows[table], error: null }),
    };
    return q;
  },
};
vi.mock("@/lib/supabase/service-role", () => ({ createServiceRoleClient: () => service }));

import { POST } from "./route";

const claim = async () => (await POST(new Request("http://x", { method: "POST" }), { params: Promise.resolve({ jobId: "j1" }) })).json();

beforeEach(() => {
  retry = { data: null, error: null };
  filters.length = 0;
});

describe("claim tells the Agent about a person's Try again", () => {
  it("is null when nobody has pressed it, and only a person's retry is looked for", async () => {
    expect(await claim()).toMatchObject({ ok: true, personRetry: null });
    expect(filters).toEqual(expect.arrayContaining([["event_type", "RETRY_SCHEDULED"], ["actor_type", "user"]]));
  });

  it("names the latest one", async () => {
    retry = { data: { id: "event-7" }, error: null };
    expect(await claim()).toMatchObject({ personRetry: "event-7" });
  });

  it("is left out when it cannot be read", async () => {
    retry = { data: null, error: { message: "down" } };
    expect(await claim()).not.toHaveProperty("personRetry");
  });
});
