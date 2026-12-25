"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { CheckCircle2, ChevronRight, Circle } from "lucide-react";
import { Button, Card, Sentences } from "@/components/ui";
import { tourEnabled } from "@/lib/onboarding-content";
import { startTour, subscribeTour } from "@/lib/tour-state";
import { getStartedDone, getStartedItems, type GetStartedFacts } from "@/lib/home/get-started";

export type { GetStartedFacts };

const hiddenKey = (userId: string) => `printio:get-started:${userId}:hidden`;
const listeners = new Set<() => void>();
const hiddenNow = new Set<string>();

function isHidden(userId: string): boolean {
  if (hiddenNow.has(userId)) return true;
  try {
    return localStorage.getItem(hiddenKey(userId)) !== null;
  } catch {
    return false;
  }
}

function hide(userId: string) {
  hiddenNow.add(userId);
  try {
    localStorage.setItem(hiddenKey(userId), "1");
  } catch {
    // hidden until reload
  }
  listeners.forEach((l) => l());
}

/** Whether the list has a place on Home: not finished and not hidden. Hidden is remembered in this browser only. */
export function useGetStarted(userId: string, facts: GetStartedFacts | null): boolean {
  const hidden = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => isHidden(userId),
    () => true,
  );
  return !!facts && !getStartedDone(facts) && !hidden;
}

export function GetStartedCard({ userId, facts }: { userId: string; facts: GetStartedFacts }) {
  const tour = useSyncExternalStore(subscribeTour, tourEnabled, () => false);
  return (
    <Card className="mb-5 !p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-bold">Get started</h2>
        <Button type="button" variant="ghost" size="sm" className="min-h-11" onClick={() => hide(userId)}>
          Hide
        </Button>
      </div>
      {facts.printerReady ? (
        <ul className="mt-1 divide-y divide-[var(--color-border)]">
          {getStartedItems(facts).map((item) => (
            <li key={item.id}>
              {item.done ? (
                <p className="flex min-h-12 items-center gap-3 text-[15px] text-[var(--color-muted)] line-through">
                  <CheckCircle2 className="h-5 w-5 shrink-0 text-[var(--color-success)]" aria-label="Done" />
                  {item.title}
                </p>
              ) : (
                <Link
                  href={item.href}
                  data-tour={item.id === "device" ? "home-setup-phone" : undefined}
                  className="flex min-h-12 items-center gap-3 rounded-[var(--radius-control)] text-[15px] font-medium focus-visible:outline-none focus-visible:shadow-[var(--ring)]"
                >
                  <Circle className="h-5 w-5 shrink-0 text-[var(--color-faint)]" aria-label="Not done" />
                  <span className="printio-text min-w-0 flex-1 [text-wrap:balance]">{item.title}</span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-[var(--color-primary)]" aria-hidden="true" />
                </Link>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="printio-text mt-1 text-sm text-[var(--color-text-2)] [text-wrap:balance]">
          <Sentences>Your school&apos;s printer is not ready yet. Ask your admin.</Sentences>
        </p>
      )}
      {tour && (
        <Button type="button" variant="ghost" size="sm" className="mt-1 min-h-11" onClick={() => startTour(userId)}>
          Show me around
        </Button>
      )}
    </Card>
  );
}
