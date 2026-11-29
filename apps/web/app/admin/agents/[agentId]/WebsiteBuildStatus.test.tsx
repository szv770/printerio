import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { deriveWebUpdateView } from "@/lib/web-update-status";
import { WebsiteBuildStatus } from "./WebsiteBuildStatus";

const NOW = Date.parse("2026-11-29T12:00:00Z");
const html = (stored: unknown) => {
  const view = deriveWebUpdateView(stored, NOW);
  return view ? renderToStaticMarkup(<WebsiteBuildStatus view={view} />) : null;
};

describe("WebsiteBuildStatus", () => {
  it("done: title, the plain message and how long ago", () => {
    const out = html({ state: "done", message: "The website was updated (now running .next-blue).", at: "2026-11-29T11:57:00Z" })!;
    expect(out).toContain("Website updated");
    expect(out).toContain("The website was updated (now running .next-blue).");
    expect(out).toContain("3 min ago");
    expect(out).toContain('role="status"');
  });

  it("failed: says so, with the script's own reason", () => {
    const out = html({ state: "failed", message: "The new website did not build (see update.log).", at: "2026-11-29T09:00:00Z" })!;
    expect(out).toContain("Website update failed");
    expect(out).toContain("did not build");
    expect(out).toContain("3 h ago");
  });

  it("building: shows building", () => {
    expect(html({ state: "building", message: "Building the new website.", at: "2026-11-29T11:59:30Z" })).toContain("Website building...");
  });

  it("escapes the self-reported message", () => {
    expect(html({ state: "failed", message: "<script>alert(1)</script>", at: "2026-11-29T11:00:00Z" })).not.toContain("<script>");
  });

  it("nothing reported: nothing rendered", () => {
    expect(html(null)).toBeNull();
  });
});
