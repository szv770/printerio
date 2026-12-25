import { describe, expect, it, vi } from "vitest";
import { fakeSupabase, ok } from "@/test/fake-supabase";

let service: ReturnType<typeof fakeSupabase>;
vi.mock("@/lib/supabase/service-role", () => ({ createServiceRoleClient: () => service.client }));

import { commandOutcome, loadSupportTech, logDigest, maskPersonal, personalWords, withoutPeople } from "./support-data";
import type { SupportAccess } from "./support-access";

const access = { organizationId: "o1", level: "fix", grantId: "g1", expiresAt: "", session: {} } as SupportAccess;

describe("what a grant shows", () => {
  it("never selects or passes on a print server's key or enrolment code", async () => {
    service = fakeSupabase((c) =>
      c.table === "agents"
        ? ok([{ id: "a1", name: "Office PC", device_secret_hash: "KEY-HASH", enrollment_code: "CODE-123", version: "1.2.3", discovered_queues: [] }])
        : ok(c.table === "organization_settings" ? null : []),
    );
    const tech = await loadSupportTech(access);
    expect(JSON.stringify(tech)).not.toMatch(/KEY-HASH|CODE-123/);
    for (const call of service.calls) expect(call.columns ?? "").not.toMatch(/secret|enrol|token|key_hash/i);
  });

  it("only ever asks for the granted school's rows", async () => {
    service = fakeSupabase((c) => ok(c.table === "organization_settings" ? null : []));
    await loadSupportTech(access);
    for (const call of service.calls) {
      expect(call.filters.some(([, col, v]) => String(col).endsWith("organization_id") && v === "o1"), call.table).toBe(true);
    }
  });

  it("says what happened in its own words, never the print computer's", () => {
    expect(commandOutcome("REFRESH_PRINTER_STATUS", "failed", { error: "secret path C:\\x" })).not.toContain("secret");
    expect(commandOutcome("CLEAR_AGENT_TEMP_FILES", "completed", { filesRemoved: 2 })).toBe("Done. 2 temporary files removed.");
    expect(commandOutcome("CHECK_FOR_UPDATE", "completed", { reason: "up_to_date", text: "zzz" })).toBe("It is up to date.");
  });

  it("masks email addresses and Windows user names in logs", () => {
    expect(maskPersonal("sent by sara@school.org from C:\\Users\\Sara Cohen\\AppData")).toBe("sent by <email> from C:\\Users\\<name>\\AppData");
  });

  it("Look only shows nothing that identifies a person: names, paths, other computers, log contents", async () => {
    const logs = {
      files: [
        { name: "agent.log", lines: ['{"ts":"2026-12-25T10:00:00.000Z","level":"info","msg":"heartbeat ok","jobId":"j","file":"Sara Cohen IEP.pdf"}', "C:\\Users\\Sara\\Sara Cohen IEP.pdf failed"] },
      ],
    };
    service = fakeSupabase((c) => {
      if (c.table === "agents") return ok([{ id: "a1", name: "Sara's PC", discovered_queues: [{ windowsQueueName: "\\\\SARAS-LAPTOP\\HP" }] }]);
      if (c.table === "printers") return ok([{ id: "p1", name: "Office copier", location: "Mrs. Cohen's room" }]);
      if (c.table === "organization_members") return ok([{ user_id: "u9" }]);
      if (c.table === "profiles") return ok([{ display_name: "Sara Cohen", email: "scohen@school.org" }]);
      if (c.table === "remote_commands" && c.filters.some(([, col]) => col === "command")) return ok([{ agent_id: "a1", result: logs, created_at: "" }]);
      return ok(c.table === "organization_settings" ? null : []);
    });
    const look = JSON.stringify(await loadSupportTech({ ...access, level: "look" }));
    expect(look).not.toMatch(/Sara\b|Cohen|scohen|SARAS-LAPTOP|IEP/i);
    expect(look).toContain("heartbeat ok");
    expect(look).toContain("Office copier");
    // Fix printing may read the school's own names (it edits them) but still never a document.
    const fix = JSON.stringify(await loadSupportTech(access));
    expect(fix).toContain("Sara's PC");
    expect(fix).not.toContain("IEP");
  });

  it("keeps a log's time, level and fixed message only", () => {
    expect(logDigest(['{"ts":"2026-12-25T10:00:00.000Z","level":"error","msg":"could not print Exam.pdf"}', "anything else"])).toEqual([
      "(2 other lines left out: they could name a person or a document)",
    ]);
  });

  it("does not blank ordinary words that are part of a display name", () => {
    const words = personalWords([{ display_name: "MLM Office", email: "office@x.org" }]);
    expect(withoutPeople("Front office copier", words)).toBe("Front office copier");
  });
});
