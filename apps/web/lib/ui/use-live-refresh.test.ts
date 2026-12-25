// @vitest-environment happy-dom
import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A faked Supabase subscription: the test plays the server's messages.
const fake = vi.hoisted(() => ({
  refresh: vi.fn(),
  status: (() => {}) as (s: string) => void,
  system: (() => {}) as (m: { extension: string; status: string }) => void,
  removed: 0,
}));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => {
    const channel = {
      on(type: string, _f: unknown, cb: never) {
        if (type === "system") fake.system = cb;
        return channel;
      },
      subscribe(cb: (s: string) => void) {
        fake.status = cb;
        return channel;
      },
    };
    return { channel: () => channel, removeChannel: () => void fake.removed++ };
  },
}));
vi.mock("./use-quiet-refresh", () => ({ useQuietRefresh: () => fake.refresh }));

import { useLiveRefresh } from "./use-live-refresh";

const count = (ms: number) => {
  fake.refresh.mockClear();
  vi.advanceTimersByTime(ms);
  return fake.refresh.mock.calls.length;
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("useLiveRefresh", () => {
  it("is slow only once the database listener is ready, and quick again when the channel fails", () => {
    const { unmount } = renderHook(() => useLiveRefresh({ channel: "c", filter: "id=eq.1", moving: true, version: "a", liveMs: 30_000, idleMs: null }));
    fake.status("SUBSCRIBED");
    expect(count(500)).toBe(1); // the re-sync after joining
    expect(count(30_000)).toBe(6); // joined is not yet live
    fake.system({ extension: "postgres_changes", status: "ok" });
    expect(count(500)).toBe(1);
    expect(count(60_000)).toBe(2);
    fake.status("CHANNEL_ERROR");
    expect(count(20_000)).toBe(4);
    unmount();
    expect(fake.removed).toBe(1);
    expect(count(60_000)).toBe(0);
  });
});
