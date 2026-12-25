import type { VisibilitySource } from "./visible-interval";

/**
 * Decides WHEN a page re-runs its server render. Supabase Realtime pushes job changes, so while it is live the timer is
 * only a slow safety net; when it is not (or drops) the timer is quick again. A hidden tab never refreshes and refreshes
 * once when shown. No React and no Supabase here: see use-live-refresh.ts.
 */
export interface LiveRefreshOptions {
  refresh: () => void;
  doc: VisibilitySource;
  /** Safety net while Realtime is delivering. */
  liveMs: number;
  /** While something is moving and Realtime is not delivering. */
  quickMs: number;
  /** While nothing is moving. Null: no timer at all (job pages); a number: dashboards, where new jobs can appear. */
  idleMs: number | null;
  /** Collapses a burst of pushed changes into one refresh. */
  debounceMs?: number;
  /** One more refresh this long after a pushed change: rows written just after the job row (events) are not pushed. */
  followUpMs?: number;
}

/** How long a change seen on a refresh may wait for its push before Realtime is no longer trusted. */
const HEARD_GRACE_MS = 5_000;

export interface LiveRefresh {
  setLive(live: boolean): void;
  setMoving(moving: boolean): void;
  /** A fingerprint of the job rows the server rendered. */
  setVersion(version: string): void;
  /** Realtime pushed a change. */
  changed(): void;
  /** One refresh shortly (debounced). */
  soon(ms: number): void;
  /** A short, bounded run of refreshes; replaces any earlier run. */
  after(delays: readonly number[]): void;
  stop(): void;
}

type Timeout = ReturnType<typeof setTimeout>;

export function createLiveRefresh(o: LiveRefreshOptions): LiveRefresh {
  let live = false;
  let trusted = true;
  let moving = false;
  let version: string | null = null;
  let liveSince = 0;
  let heardAt = -Infinity;
  let timer: ReturnType<typeof setInterval> | null = null;
  let timerMs: number | null = null;
  let soonTimer: Timeout | null = null;
  let followTimer: Timeout | null = null;
  let checkTimer: Timeout | null = null;
  let tail: Timeout[] = [];

  const visible = () => o.doc.visibilityState === "visible";
  const run = () => {
    if (!visible()) return;
    try {
      o.refresh();
    } catch {
      // a failed refresh must not stop the next one
    }
  };
  const wanted = () => {
    if (!visible() || (!moving && o.idleMs === null)) return null;
    if (live && trusted) return o.liveMs;
    return moving ? o.quickMs : o.idleMs;
  };
  const schedule = () => {
    const ms = wanted();
    if (ms === timerMs) return;
    if (timer !== null) clearInterval(timer);
    timer = ms === null ? null : setInterval(run, ms);
    timerMs = ms;
  };
  const clearOnce = () => {
    for (const t of [soonTimer, followTimer, checkTimer, ...tail]) if (t !== null) clearTimeout(t);
    soonTimer = followTimer = checkTimer = null;
    tail = [];
  };
  const soon = (ms: number) => {
    if (soonTimer !== null) clearTimeout(soonTimer);
    soonTimer = setTimeout(run, ms);
  };
  const onVisibility = () => {
    if (visible()) run();
    else clearOnce();
    schedule();
  };
  o.doc.addEventListener("visibilitychange", onVisibility);

  return {
    setLive(next) {
      if (next && !live) {
        liveSince = Date.now();
        trusted = true;
      }
      live = next;
      schedule();
    },
    setMoving(next) {
      moving = next;
      schedule();
    },
    setVersion(next) {
      const before = version;
      version = next;
      if (before === null || before === next || !live || !trusted || !visible()) return;
      const seenAt = Date.now();
      // Missed while the subscription was still starting is expected.
      if (seenAt - liveSince < HEARD_GRACE_MS) return;
      if (checkTimer !== null) clearTimeout(checkTimer);
      checkTimer = setTimeout(() => {
        if (heardAt >= seenAt - HEARD_GRACE_MS) return;
        trusted = false;
        schedule();
      }, HEARD_GRACE_MS);
    },
    changed() {
      heardAt = Date.now();
      trusted = true;
      schedule();
      const debounceMs = o.debounceMs ?? 0;
      soon(debounceMs);
      if (o.followUpMs) {
        if (followTimer !== null) clearTimeout(followTimer);
        followTimer = setTimeout(run, debounceMs + o.followUpMs);
      }
    },
    soon,
    after(delays) {
      for (const t of tail) clearTimeout(t);
      tail = delays.map((ms) => setTimeout(run, ms));
    },
    stop() {
      o.doc.removeEventListener("visibilitychange", onVisibility);
      clearOnce();
      if (timer !== null) clearInterval(timer);
      timer = null;
      timerMs = null;
    },
  };
}
