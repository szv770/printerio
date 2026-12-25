/**
 * How often a page re-runs its server render while someone is looking at it (lib/ui/live-refresh.ts). Realtime pushes
 * job changes, so the *_LIVE_MS values are only safety nets while it works; the others apply when it does not.
 */
/** Home and admin dashboards with nothing moving and no Realtime. */
export const HOME_REFRESH_MS = 30_000;
export const HOME_LIVE_MS = 60_000;
/** Anything moving while Realtime is not delivering. */
export const ACTIVE_JOB_REFRESH_MS = 5_000;
/** A job list or job page with a moving job while Realtime is delivering. */
export const ACTIVE_JOB_LIVE_MS = 30_000;
