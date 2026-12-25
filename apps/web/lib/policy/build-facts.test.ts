import { describe, expect, it, vi } from "vitest";
import { failure, fakeSupabase, ok, type FakeCall } from "@/test/fake-supabase";

vi.mock("server-only", () => ({}));
import { evaluateJobPolicy, type PolicyEvalInput } from "./build-facts";

const input: PolicyEvalInput = {
  organizationId: "org-1", userId: "user-1", role: "student", department: null, printerId: "printer-1",
  pageCount: 60, copies: 1, colorMode: "bw", duplex: false, paperSize: "letter",
  finishingStaple: false, finishingBooklet: false, finishingPunch: false, estimatedPhysicalSheets: 60, estimatedCostCents: null,
};
const rows: Record<string, unknown> = {
  group_members: [],
  organization_settings: { default_policy_action: "allow", quota_basis: "physical_sheets", admins_bypass_restrictions: true },
  print_policies: [{ id: "policy-1" }],
  policy_rules: [{ id: "rule-1", conditions: [{ field: "pageCount", operator: "gt", value: 50 }], action: "require_approval", reason_label: "Over 50 pages", priority: 100, enabled: true }],
  quotas: [{ scope_type: "role", scope_value: "student", limit_value: 30 }],
  monthly_usage: null,
};
const client = (failing?: string) =>
  fakeSupabase((c: FakeCall) => (c.table === failing ? failure("no answer") : ok(rows[c.table]))).client as never;

describe("evaluateJobPolicy", () => {
  it("applies the school's rule and limit", async () => {
    const res = await evaluateJobPolicy(client(), input);
    expect(res.result.action).toBe("require_approval");
    expect(res.quotaLimit).toBe(30);
  });

  it.each(["group_members", "organization_settings", "print_policies", "policy_rules", "quotas"])(
    "refuses to decide when %s cannot be read, instead of printing without rules",
    async (table) => {
      await expect(evaluateJobPolicy(client(table), input)).rejects.toBeTruthy();
    },
  );
});
