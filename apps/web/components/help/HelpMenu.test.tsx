// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { HelpMenu } from "./HelpMenu";
import { helpTopicFor } from "@/lib/onboarding-content";

vi.mock("next/navigation", () => ({ usePathname: () => "/jobs", useRouter: () => ({ push: vi.fn() }) }));

afterEach(cleanup);

function open(props: Partial<Parameters<typeof HelpMenu>[0]> = {}) {
  const view = render(
    <header>
      <HelpMenu userId="u1" variant="student" {...props} />
    </header>,
  );
  const trigger = screen.getByRole("button", { name: "Help" });
  fireEvent.click(trigger);
  return { view, trigger };
}

describe("Help", () => {
  it("is drawn straight into the page body, not inside the header or menu that holds its button", () => {
    const { view } = open();
    const dialog = screen.getByRole("dialog");
    expect(view.container.contains(dialog)).toBe(false);
    expect(dialog.parentElement?.parentElement).toBe(document.body);
  });

  it("answers for the page you are on", () => {
    open();
    expect(screen.getByText("How do I cancel?")).toBeTruthy();
    cleanup();
    open({ variant: "admin", compact: true, pathnameOverride: "/admin" });
    expect(screen.getByText("What do I set up first?")).toBeTruthy();
  });

  it("keeps focus inside, closes on Escape without closing anything behind it, and gives focus back", () => {
    const behind = vi.fn();
    document.addEventListener("keydown", behind);
    const { trigger } = open();
    const close = screen.getByRole("button", { name: "Close help" });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(close, { key: "Tab" });
    expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true);
    behind.mockClear();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(behind).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger);
    document.removeEventListener("keydown", behind);
  });

  it("sends a school admin to Help from Printio, and everybody else to their admin", () => {
    open({ variant: "admin", canAskPrintio: true });
    expect(screen.getByRole("link", { name: "Get help from Printio" }).getAttribute("href")).toBe("/admin/support");
    cleanup();
    open({ variant: "admin" });
    expect(screen.getByText(/Ask your admin/)).toBeTruthy();
  });

  it("picks a topic by path", () => {
    expect(helpTopicFor("/admin/agents/abc")).toBe("servers");
    expect(helpTopicFor("/admin")).toBe("overview");
    expect(helpTopicFor("/admin/reports")).toBe("general");
  });
});
