// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

let share: { id: string; name: string } | null = null;
let offer = false;
vi.mock("@/components/pwa/PendingShareBanner", () => ({ usePendingShare: () => share, PendingShareBanner: () => <p>SHARE</p> }));
vi.mock("@/components/pwa/InstallCard", () => ({ InstallCard: () => <p>INSTALL</p> }));
vi.mock("@/components/devices/SetupFeedbackCard", () => ({ SetupFeedbackCard: () => <p>FEEDBACK</p> }));
vi.mock("@/components/help/TourOffer", () => ({ useTourOffer: () => offer, TourOffer: () => <p>OFFER</p> }));

import { HomePrompt } from "./HomePrompt";

const fresh = { hasPrinted: false, devicePrinted: false, printerReady: true };
const all = ["SHARE", "FEEDBACK", "OFFER", "Get started", "INSTALL"];
const shown = () => all.filter((t) => screen.queryByText(t));

afterEach(() => {
  cleanup();
  localStorage.clear();
  share = null;
  offer = false;
});

describe("Home shows one prompt at a time", () => {
  it("picks the most pressing one", () => {
    share = { id: "1", name: "a.pdf" };
    offer = true;
    const feedback = [{ id: "d", name: "Phone", device_type: "android" }];
    render(<HomePrompt userId="u1" feedback={feedback} getStarted={fresh} />);
    expect(shown()).toEqual(["SHARE"]);
    cleanup();
    share = null;
    render(<HomePrompt userId="u1" feedback={feedback} getStarted={fresh} />);
    expect(shown()).toEqual(["FEEDBACK"]);
    cleanup();
    render(<HomePrompt userId="u1" feedback={[]} getStarted={fresh} />);
    expect(shown()).toEqual(["OFFER"]);
    cleanup();
    offer = false;
    render(<HomePrompt userId="u1" feedback={[]} getStarted={fresh} />);
    expect(shown()).toEqual(["Get started"]);
  });

  it("drops the Get started list once done, and ticks a half-done one", () => {
    render(<HomePrompt userId="u2" feedback={[]} getStarted={{ ...fresh, hasPrinted: true }} />);
    expect(screen.getByLabelText("Done")).toBeTruthy();
    expect(screen.getAllByRole("link")).toHaveLength(1);
    cleanup();
    render(<HomePrompt userId="u2" feedback={[]} getStarted={{ ...fresh, hasPrinted: true, devicePrinted: true }} />);
    expect(shown()).toEqual(["INSTALL"]);
  });

  it("can be hidden", () => {
    render(<HomePrompt userId="u3" feedback={[]} getStarted={fresh} />);
    fireEvent.click(screen.getByRole("button", { name: "Hide" }));
    expect(shown()).toEqual(["INSTALL"]);
  });
});
