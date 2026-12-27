// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TourHost } from "./TourHost";
import { TourOffer } from "./TourOffer";
import { TOUR_ENABLED } from "@/lib/onboarding-content";
import { endTour, readTourStep, setTourStep } from "@/lib/tour-state";

beforeEach(() => {
  // Layout does not exist in the test DOM: give every element a box.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ top: 100, bottom: 144, left: 10, right: 110, width: 100, height: 44, x: 10, y: 100, toJSON: () => "" });
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("NEXT_PUBLIC_PRINTIO_TOUR", "1");
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  endTour();
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const later = () => act(() => void vi.advanceTimersByTime(8000));

/** A student Home with the phone step's targets missing. */
function Home({ path = "/home" }: { path?: string }) {
  return (
    <>
      <a data-tour="home-print-cta">Print</a>
      <a data-tour="nav-my-jobs">My jobs</a>
      <button data-tour="help-button">Help</button>
      <TourHost variant="student" pathname={path} />
    </>
  );
}

describe("guided tour", () => {
  it("is switched on in the code: offers itself, but starts only when asked", () => {
    expect(TOUR_ENABLED).toBe(true);
    vi.unstubAllEnvs();
    render(
      <>
        <Home />
        <TourOffer userId="u-new" />
      </>,
    );
    later();
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show me around" }));
    later();
    expect(screen.getByRole("dialog", { name: "Tour" })).toBeTruthy();
    expect(screen.queryByText("New here?")).toBeNull();
  });

  it("offers once, and No thanks is remembered", () => {
    render(<TourOffer userId="u1" />);
    fireEvent.click(screen.getByRole("button", { name: "No thanks" }));
    expect(screen.queryByText("Show me around")).toBeNull();
    expect(readTourStep()).toBeNull();
  });

  it("leaves out a step whose button is not there, forwards and back", () => {
    setTourStep(0);
    render(<Home />);
    later();
    expect(screen.getByText("1 of 3")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    later();
    expect(screen.getByText("See if it printed.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    later();
    expect(screen.getByText("Print a file from here.")).toBeTruthy();
  });

  it("waits while the person is on another page, and Esc ends it", () => {
    setTourStep(2);
    const view = render(<Home path="/jobs" />);
    later();
    expect(screen.queryByRole("dialog")).toBeNull();
    view.rerender(<Home />);
    later();
    expect(screen.getByText("See if it printed.")).toBeTruthy();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(readTourStep()).toBeNull();
  });
});
