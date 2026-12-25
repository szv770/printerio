import { describe, expect, it, vi } from "vitest";
import { createQuietRefresh } from "./quiet-refresh";

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("createQuietRefresh", () => {
  it("uses the server action, not the router (router.refresh re-prefetches every visible link)", async () => {
    const action = vi.fn().mockResolvedValue(undefined);
    const fallback = vi.fn();
    createQuietRefresh(action, fallback)();
    await tick();
    expect(action).toHaveBeenCalledTimes(1);
    expect(fallback).not.toHaveBeenCalled();
  });

  it("never overlaps, and a request made meanwhile runs once afterwards", async () => {
    let done!: () => void;
    const action = vi.fn(() => new Promise<void>((r) => (done = r)));
    const run = createQuietRefresh(action, vi.fn());
    run();
    run();
    run();
    expect(action).toHaveBeenCalledTimes(1);
    done();
    await tick();
    expect(action).toHaveBeenCalledTimes(2);
  });

  it("falls back to the router when the server answers oddly (new build, signed out)", async () => {
    const fallback = vi.fn();
    createQuietRefresh(vi.fn().mockRejectedValue(new Error("Server Action was not found")), fallback)();
    await tick();
    expect(fallback).toHaveBeenCalledTimes(1);
  });

  it("does nothing when the network is down: the next tick tries again", async () => {
    const fallback = vi.fn();
    const action = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    const run = createQuietRefresh(action, fallback);
    run();
    await tick();
    run();
    await tick();
    expect(fallback).not.toHaveBeenCalled();
    expect(action).toHaveBeenCalledTimes(2);
  });
});
