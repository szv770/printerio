"use client";

import { useLiveRefresh } from "@/lib/ui/use-live-refresh";
import { HOME_LIVE_MS, HOME_REFRESH_MS } from "@/lib/ui/refresh-intervals";

/**
 * Keeps a dashboard current, so a job that comes through shows up without a reload: Realtime pushes it, and a timer
 * backs that up (lib/ui/live-refresh.ts). Paused while hidden, refreshes once when the tab is shown again.
 */
export function AutoRefresh({
  filter,
  moving,
  version,
}: {
  /** The print_jobs rows this dashboard shows, e.g. `created_by=eq.<id>`. */
  filter: string;
  moving: boolean;
  /** Fingerprint of the job rows on screen. */
  version: string;
}) {
  useLiveRefresh({ channel: "dashboard", filter, moving, version, liveMs: HOME_LIVE_MS, idleMs: HOME_REFRESH_MS, debounceMs: 1_000, followUpMs: 3_000 });
  return null;
}
