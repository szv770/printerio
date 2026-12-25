"use client";

import { useState } from "react";
import { PendingShareBanner, usePendingShare } from "@/components/pwa/PendingShareBanner";
import { InstallCard } from "@/components/pwa/InstallCard";
import { SetupFeedbackCard, type FeedbackCardItem } from "@/components/devices/SetupFeedbackCard";
import { TourOffer, useTourOffer } from "@/components/help/TourOffer";
import { GetStartedCard, useGetStarted, type GetStartedFacts } from "./GetStartedCard";

/**
 * Home shows at most ONE prompt. In order: a shared PDF that is waiting, "Did it come out OK?", the tour offer, the
 * Get started list, and last the "add to home screen" card.
 */
export function HomePrompt({
  userId,
  feedback,
  getStarted,
}: {
  userId: string;
  feedback: FeedbackCardItem[];
  /** Null when this person does not get the list (admins and approvers have their own). */
  getStarted: GetStartedFacts | null;
}) {
  const share = usePendingShare();
  const offer = useTourOffer(userId);
  const list = useGetStarted(userId, getStarted);
  // Answering the question reloads the page's data without it; the thank-you must stay until it is closed.
  const [asked, setAsked] = useState(feedback.length > 0);
  if (!asked && feedback.length > 0) setAsked(true);

  // Still looking in the browser for a shared file: show nothing rather than swap one card for another.
  if (share === undefined) return null;
  if (share) return <PendingShareBanner where="home" />;
  if (asked) return <SetupFeedbackCard devices={feedback} />;
  if (offer) return <TourOffer userId={userId} />;
  if (list && getStarted) return <GetStartedCard userId={userId} facts={getStarted} />;
  return <InstallCard />;
}
