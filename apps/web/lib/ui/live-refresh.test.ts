import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLiveRefresh, type LiveRefreshOptions } from "./live-refresh";
import type { VisibilitySource } from "./visible-interval";

function fakeDoc(initial: "visible" | "hidden" = "visible") {
  let state = initial;
  const listeners = new Set<() => void>();
  const doc: VisibilitySource = {
    get visibilityState() {
      return state;
    },
    addEventListener: (_t, l) => void listeners.add(l),
    removeEventListener: (_t, l) => void listeners.delete(l),
  };
  return {
    doc,
    set: (s: "visible" | "hidden") => {
      state = s;
      for (const l of [...listeners]) l();
    },
    listenerCount: () => listeners.size,
  };
}

function make(over: Partial<LiveRefreshOptions> = {}, visibility: "visible" | "hidden" = "visible") {
  const f = fakeDoc(visibility);
  const refresh = vi.fn();
  const live = createLiveRefresh({ refresh, doc: f.doc, liveMs: 30_000, quickMs: 5_000, idleMs: null, ...over });
  live.setMoving(true);
  return { ...f, refresh, live };
}

const times = (fn: ReturnType<typeof vi.fn>, ms: number) => {
  fn.mockClear();
  vi.advanceTimersByTime(ms);
  return fn.mock.calls.length;
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("createLiveRefresh", () => {
  it("is quick until Realtime is live, slow while it is, quick again when it drops", () => {
    const m = make();
    expect(times(m.refresh, 60_000)).toBe(12);
    m.live.setLive(true);
    expect(times(m.refresh, 60_000)).toBe(2);
    m.live.setLive(false);
    expect(times(m.refresh, 5_000)).toBe(1);
  });

  it("has no timer when nothing is moving (idleMs null), live or not", () => {
    const m = make();
    m.live.setMoving(false);
    expect(times(m.refresh, 600_000)).toBe(0);
    m.live.setLive(true);
    expect(times(m.refresh, 600_000)).toBe(0);
  });

  it("dashboards: 30 s with nothing moving and no Realtime, the live interval with it", () => {
    const m = make({ idleMs: 30_000, liveMs: 60_000 });
    m.live.setMoving(false);
    expect(times(m.refresh, 60_000)).toBe(2);
    m.live.setLive(true);
    expect(times(m.refresh, 60_000)).toBe(1);
  });

  it("a hidden tab never refreshes, and refreshes once when shown, even when finished", () => {
    const m = make();
    m.live.setMoving(false);
    m.set("hidden");
    m.live.changed();
    m.live.soon(0);
    m.live.after([1_000]);
    expect(times(m.refresh, 120_000)).toBe(0);
    m.refresh.mockClear();
    m.set("visible");
    expect(m.refresh).toHaveBeenCalledTimes(1);
  });

  it("does not start in a tab opened hidden", () => {
    const m = make({}, "hidden");
    expect(times(m.refresh, 60_000)).toBe(0);
  });

  it("a pushed change refreshes at once and once more (the event row is written just after the job row)", () => {
    const m = make({ debounceMs: 0, followUpMs: 3_000 });
    m.live.setLive(true);
    m.refresh.mockClear();
    m.live.changed();
    vi.advanceTimersByTime(0);
    expect(m.refresh).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(3_000);
    expect(m.refresh).toHaveBeenCalledTimes(2);
  });

  it("collapses a burst of pushed changes into one refresh", () => {
    const m = make({ debounceMs: 2_000 });
    m.live.setLive(true);
    m.refresh.mockClear();
    for (let i = 0; i < 5; i++) m.live.changed();
    vi.advanceTimersByTime(2_000);
    expect(m.refresh).toHaveBeenCalledTimes(1);
  });

  it("after() runs a bounded tail", () => {
    const m = make();
    m.live.setMoving(false);
    m.live.after([3_000, 10_000]);
    expect(times(m.refresh, 600_000)).toBe(2);
  });

  // Seen on the real site: Realtime connected but an update never arrived.
  it("goes back to quick when a refresh shows a change Realtime never announced, until it speaks again", () => {
    const m = make();
    m.live.setVersion("a");
    m.live.setLive(true);
    vi.advanceTimersByTime(20_000);
    m.live.setVersion("b");
    vi.advanceTimersByTime(5_000);
    expect(times(m.refresh, 20_000)).toBe(4);
    m.live.changed();
    vi.advanceTimersByTime(10_000);
    expect(times(m.refresh, 60_000)).toBe(2);
  });

  it("keeps trusting Realtime when the change is announced, before or just after the data arrives", () => {
    const m = make();
    m.live.setVersion("a");
    m.live.setLive(true);
    vi.advanceTimersByTime(20_000);
    m.live.changed();
    m.live.setVersion("b");
    vi.advanceTimersByTime(20_000);
    m.live.setVersion("c");
    vi.advanceTimersByTime(1_000);
    m.live.changed();
    vi.advanceTimersByTime(10_000);
    expect(times(m.refresh, 60_000)).toBe(2);
  });

  it("stop() leaves no timer and no listener", () => {
    const m = make();
    m.live.changed();
    m.live.after([1_000]);
    m.live.stop();
    expect(vi.getTimerCount()).toBe(0);
    expect(m.listenerCount()).toBe(0);
    expect(times(m.refresh, 60_000)).toBe(0);
  });
});
