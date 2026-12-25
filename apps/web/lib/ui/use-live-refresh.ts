"use client";

import { useEffect, useRef } from "react";
import { createClient } from "@/lib/supabase/client";
import { createLiveRefresh, type LiveRefresh } from "./live-refresh";
import { ACTIVE_JOB_REFRESH_MS } from "./refresh-intervals";
import { useQuietRefresh } from "./use-quiet-refresh";

export interface PrintJobChange {
  eventType: string;
  new: Record<string, unknown>;
  old: Record<string, unknown>;
}

export interface UseLiveRefreshOptions {
  /** Channel name and the print_jobs rows to listen for. RLS still decides what is delivered. */
  channel: string;
  filter: string;
  onChange?: (change: PrintJobChange) => void;
  moving: boolean;
  version: string;
  liveMs: number;
  idleMs: number | null;
  debounceMs?: number;
  followUpMs?: number;
}

let channelSeq = 0;

/**
 * One print_jobs subscription plus the timer behind it (lib/ui/live-refresh.ts).
 *
 * `.subscribe()` is async, and a change that lands before the handshake finishes is missed with no error and no replay
 * (it bit a real user right after "Print again"), so a refresh runs once the channel is joined and once more when the
 * server says the database listener is ready. Only that second message counts as "live".
 */
export function useLiveRefresh(options: UseLiveRefreshOptions) {
  const { channel, filter, moving, version, liveMs, idleMs, debounceMs, followUpMs } = options;
  const refresh = useQuietRefresh();
  const controller = useRef<LiveRefresh | null>(null);
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });

  useEffect(() => {
    const live = createLiveRefresh({ refresh, doc: document, liveMs, quickMs: ACTIVE_JOB_REFRESH_MS, idleMs, debounceMs, followUpMs });
    controller.current = live;
    live.setMoving(latest.current.moving);
    live.setVersion(latest.current.version);

    const supabase = createClient();
    const subscription = supabase
      .channel(`${channel}-${++channelSeq}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "print_jobs", filter }, (payload) => {
        latest.current.onChange?.(payload as unknown as PrintJobChange);
        live.changed();
      })
      .on("system", {}, (message: { extension?: string; status?: string }) => {
        if (message.extension !== "postgres_changes") return;
        live.setLive(message.status === "ok");
        if (message.status === "ok") live.soon(500);
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") live.soon(500);
        else live.setLive(false);
      });

    return () => {
      live.stop();
      controller.current = null;
      supabase.removeChannel(subscription);
    };
  }, [channel, filter, liveMs, idleMs, debounceMs, followUpMs, refresh]);

  useEffect(() => {
    controller.current?.setMoving(moving);
    controller.current?.setVersion(version);
  }, [moving, version]);

  return controller;
}
