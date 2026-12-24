import { expect, it, vi } from "vitest";

const createBrowserClient = vi.fn();
vi.mock("@supabase/ssr", () => ({ createBrowserClient: (...args: unknown[]) => createBrowserClient(...args) }));

import { createClient } from "./client";

// With URL detection on, the client redeems the invite in /join?code=... as a sign-in code (404 in Supabase's log) and
// can then delete the PKCE verifier Google sign-in needs. Seen live on 2026-12-23.
it("never looks for a sign-in code in the page address", () => {
  createClient();
  expect(createBrowserClient.mock.calls[0]![2]).toMatchObject({ auth: { detectSessionInUrl: false } });
});
