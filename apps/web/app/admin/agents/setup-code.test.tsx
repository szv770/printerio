import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("./[agentId]/UpdatePanel", () => ({ UpdatePanel: () => <button>Update now</button> }));
const redirect = vi.fn();
let agents: unknown[] = [];
vi.mock("next/navigation", () => ({ redirect: (to: string) => redirect(to), useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/admin/agents" }));
vi.mock("@/lib/auth/session", () => ({ requireOrgRole: async () => ({ membership: { organization_id: "o1", role: "org_admin" } }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ from: () => ({ select: () => ({ eq: () => ({ order: async () => ({ data: agents }) }) }) }) }),
}));

import AgentsPage from "./page";
import { AgentDetail } from "./[agentId]/AgentDetail";

const agent = {
  id: "a1",
  organization_id: "o1",
  name: "Office PC",
  status: "pending",
  enrollment_code: "ABCD-2345",
  enrollment_code_expires_at: "2026-12-26T10:00:00Z",
  last_seen_at: null,
  hostname: null,
  version: null,
  paused_at: null,
  poll_interval_seconds: null,
} as never;

describe("a print server that has not connected yet", () => {
  it("stays on the list, with its setup code showing", async () => {
    agents = [agent];
    const html = renderToStaticMarkup(await AgentsPage({ searchParams: Promise.resolve({}) }));
    expect(redirect).not.toHaveBeenCalled();
    expect(html).toContain("ABCD-2345");
  });

  it("shows the code on its own page and offers no update", () => {
    const html = renderToStaticMarkup(
      <AgentDetail
        agent={agent}
        connection={{ label: "Not connected", tone: "warning", detail: "" }}
        version={{ state: "unknown", label: "Unknown", detail: "" } as never}
        activity={{ summary: "", lastAt: null } as never}
        pausedByLabel={null}
        queues={[]}
        recentCommands={[]}
        nowMs={0}
        canManage
      />,
    );
    expect(html).toContain("ABCD-2345");
    expect(html).not.toContain("Update now");
  });
});
