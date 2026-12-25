"use client";

import { useSyncExternalStore } from "react";
import { Button, Card } from "@/components/ui";
import { tourEnabled } from "@/lib/onboarding-content";
import { answerTourOffer, startTour, subscribeTour, tourAnswered } from "@/lib/tour-state";

/** True while the offer should be on screen: tour switched on and this person has not answered yet. */
export function useTourOffer(userId: string): boolean {
  const unanswered = useSyncExternalStore(
    subscribeTour,
    () => !tourAnswered(userId),
    () => false,
  );
  return tourEnabled() && unanswered;
}

/** Offered once, never started by itself. */
export function TourOffer({ userId }: { userId: string }) {
  if (!useTourOffer(userId)) return null;
  return (
    <Card className="mb-5 flex flex-wrap items-center justify-between gap-3 !p-4">
      <p className="text-[15px] font-semibold">New here?</p>
      <div className="flex gap-2">
        <Button type="button" variant="ghost" className="min-h-11" onClick={() => answerTourOffer(userId)}>
          No thanks
        </Button>
        <Button type="button" className="min-h-11" onClick={() => startTour(userId)}>
          Show me around
        </Button>
      </div>
    </Card>
  );
}
