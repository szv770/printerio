import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
/** The print server's file bucket (lib/files/store.ts), faked: records removals, signs a fixed link. */
const files = vi.hoisted(() => ({ removed: [] as string[][] }));
vi.mock("@/lib/files/store", () => ({
  fileBucket: () => ({
    createSignedUrl: async () => ({ data: { signedUrl: "https://storage/x.pdf" }, error: null }),
    remove: async (p: string[]) => {
      files.removed.push(p);
      return { data: [], error: null };
    },
  }),
}));
import { OFFICE_NOT_INSTALLED_MESSAGE } from "./file-kind";
import { CONVERSION_MESSAGES, isOwnConversionSource, QUEUED_GIVE_UP_MS, viewConversion } from "./conversions";

const ID = "11111111-2222-3333-4444-555555555555";

function fakeDb(row: Record<string, unknown> | null) {
  const updates: unknown[] = [];
  const removed = files.removed;
  removed.length = 0;
  const db = {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row }) }) }),
      update: (u: unknown) => {
        updates.push(u);
        const chain = { eq: () => chain, select: () => ({ maybeSingle: async () => ({ data: { id: ID } }) }) };
        return chain;
      },
    }),
  };
  return { db: db as never, updates, removed };
}

const base = { id: ID, requested_by: "u1", source_path: "gateway-intake/u1/a.docx", result_path: null, error_code: null, lease_until: null };

describe("viewConversion", () => {
  it("shows the not-installed message the agent reported", async () => {
    const { db } = fakeDb({ ...base, status: "failed", error_code: "not_installed", created_at: new Date().toISOString() });
    expect(await viewConversion(db, "u1", ID)).toEqual({ status: "failed", message: OFFICE_NOT_INSTALLED_MESSAGE });
  });

  it("gives up a conversion nobody picked up, and deletes the member's file", async () => {
    const now = Date.now();
    const { db, updates, removed } = fakeDb({ ...base, status: "queued", created_at: new Date(now - QUEUED_GIVE_UP_MS - 1000).toISOString() });
    expect(await viewConversion(db, "u1", ID, now)).toEqual({ status: "failed", message: CONVERSION_MESSAGES.expired });
    expect(updates).toEqual([{ status: "failed", error_code: "expired", lease_until: null }]);
    expect(removed).toEqual([["gateway-intake/u1/a.docx"]]);
  });

  it("a finished one gives a short-lived link; someone else's is not shown", async () => {
    const done = { ...base, status: "done", result_path: "gateway-intake/u1/c.pdf", created_at: new Date().toISOString() };
    expect(await viewConversion(fakeDb(done).db, "u1", ID)).toEqual({ status: "done", url: "https://storage/x.pdf", path: "gateway-intake/u1/c.pdf" });
    expect(await viewConversion(fakeDb(done).db, "u2", ID)).toBeNull();
  });
});

it("isOwnConversionSource only accepts the member's own upload path with the right extension", () => {
  const p = `gateway-intake/u1/${ID}.docx`;
  expect(isOwnConversionSource("u1", "docx", p)).toBe(true);
  expect(isOwnConversionSource("u2", "docx", p)).toBe(false);
  expect(isOwnConversionSource("u1", "xlsx", p)).toBe(false);
  expect(isOwnConversionSource("u1", "docx", `gateway-intake/u1/../u2/${ID}.docx`)).toBe(false);
});
