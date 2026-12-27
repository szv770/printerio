// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { EarlyWarnings } from "./EarlyWarnings";
import { WarningsSection } from "@/app/platform/(console)/schools/[schoolId]/WarningsSection";
import type { SchoolWarning } from "@/lib/platform/warnings";

vi.mock("@/app/platform/(console)/schools/[schoolId]/support/warnings/actions", () => ({ takeWarningAction: async () => ({}) }));

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("the admin's notes", () => {
  it("a solved line can be dismissed and stays dismissed", () => {
    const solved = [{ id: "p1", text: "Solved: your print server is back." }];
    render(<EarlyWarnings notes={[]} solved={solved} />);
    fireEvent.click(screen.getByRole("button", { name: /Dismiss/ }));
    expect(screen.queryByText(solved[0]!.text)).toBeNull();
    cleanup();
    render(<EarlyWarnings notes={[]} solved={solved} />);
    expect(screen.queryByText(solved[0]!.text)).toBeNull();
  });
});

const warning = (over: Partial<SchoolWarning> = {}): SchoolWarning => ({
  id: "p1", name: "Print server offline", team: true, openedAt: "2026-03-10T11:00:00Z", solvedAt: null, closed: false, facts: [], lastSeenAt: null,
  decidedBy: "A fixed rule", toldAt: null, taken: null, ...over,
});
const show = (w: SchoolWarning, canTake = true) =>
  render(<WarningsSection schoolId="s1" warnings={{ state: "ok", open: w.solvedAt ? [] : [w], solved: w.solvedAt ? [w] : [] }} canTake={canTake} />);
const button = () => screen.queryByRole("button", { name: "I'm on it" });

describe("the I'm on it button", () => {
  it("is there only for an open team problem nobody has, and somebody who may press it", () => {
    show(warning());
    expect(button()).not.toBeNull();
    for (const [w, can] of [
      [warning(), false],
      [warning({ team: false }), true],
      [warning({ solvedAt: "2026-03-10T12:00:00Z" }), true],
      [warning({ taken: { at: "2026-03-10T11:30:00Z", by: "Pat" } }), true],
    ] as const) {
      cleanup();
      show(w, can);
      expect(button()).toBeNull();
    }
  });

  it("the section is not there before 0069 or with Look only off", () => {
    for (const state of ["off", "hidden"] as const) {
      const { container } = render(<WarningsSection schoolId="s1" warnings={{ state }} canTake />);
      expect(container.innerHTML).toBe("");
    }
  });
});
