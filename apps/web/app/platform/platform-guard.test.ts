import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Fails closed: every page, layout, route and Server Action file under app/platform must call the gate itself
 * (lib/platform/access.ts), not rely on a layout. The behaviour of each action is in platform-actions.test.ts.
 */
const root = __dirname;
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
const source = (p: string) => readFileSync(p, "utf8");
const rel = (p: string) => path.relative(root, p).split(path.sep).join("/");

const all = files(root).filter((p) => !/\.test\.tsx?$/.test(p));
const entries = all.filter((p) => /(^|\/)(page|layout|route)\.tsx?$/.test(rel(p)));
const actionFiles = all.filter((p) => /^\s*["']use server["']/m.test(source(p)));

/** The two-step page is where the second step happens, so it asks for a team member only. */
const isTwoStep = (p: string) => rel(p).startsWith("two-step/");
/** A school's support access: these need the school's live grant too, not only a platform role. */
const isSupport = (p: string) => rel(p).includes("/support/");

describe("app/platform is gated everywhere", () => {
  it("finds the pages and actions it is meant to check", () => {
    expect(entries.length).toBeGreaterThanOrEqual(5);
    expect(actionFiles.length).toBeGreaterThanOrEqual(3);
  });

  it.each(entries.map((p) => [rel(p), p]))("%s checks the caller", (_name, p) => {
    if (rel(p).endsWith("route.ts")) expect(source(p)).toMatch(/await checkSupport\(/);
    else expect(source(p)).toMatch(isTwoStep(p) ? /await platformPersonPage\(\)/ : /await platformPage\(/);
  });

  it("finds the support pages, actions and the document route", () => {
    expect(all.filter(isSupport).map(rel).filter((p) => /(page\.tsx|route\.ts|actions\.ts)$/.test(p)).length).toBeGreaterThanOrEqual(3);
  });

  it.each(all.filter((p) => isSupport(p) && /(page\.tsx|route\.ts|actions\.ts)$/.test(p)).map((p) => [rel(p), p]))(
    "%s asks checkSupport() before reading or writing anything",
    (_name, p) => {
      const code = source(p).split(/^export (?:default )?async function /m).slice(1);
      expect(code.length).toBeGreaterThan(0);
      for (const body of code) {
        const at = body.indexOf("await checkSupport(");
        expect(at, body.slice(0, 60)).toBeGreaterThan(-1);
        expect(body.slice(0, at)).not.toMatch(/createServiceRoleClient|createClient|formData\.get|loadSupport|recordSupport/);
      }
    },
  );

  it("the school page asks checkSupport() before loading anything a grant opens", () => {
    const page = source(path.join(root, "(console)/schools/[schoolId]/page.tsx"));
    const at = page.indexOf("await checkSupport(");
    expect(at).toBeGreaterThan(-1);
    expect(page.indexOf("await loadSupportTech(")).toBeGreaterThan(at);
  });

  it.each(actionFiles.map((p) => [rel(p), p]))("%s: every exported action checks the caller first", (_name, p) => {
    const parts = source(p).split(/^export async function /m).slice(1);
    expect(parts.length).toBeGreaterThan(0);
    for (const body of parts) {
      const guard = isTwoStep(p) ? "await requirePlatformPerson()" : isSupport(p) ? "await checkSupport(" : "await requirePlatformRole(";
      const at = body.indexOf(guard);
      expect(at, body.slice(0, 60)).toBeGreaterThan(-1);
      expect(body.slice(0, at), "nothing may run before the check").not.toMatch(/createServiceRoleClient|createClient|formData\.get/);
    }
    expect(source(p)).not.toMatch(/^export const /m);
  });

  it("the old join button and its action are gone, and no platform code adds a school member", () => {
    for (const p of all) {
      expect(source(p), rel(p)).not.toMatch(/joinOrganization|JoinOrganizationButton/);
      expect(source(p), rel(p)).not.toMatch(/from\(["']organization_members["']\)/);
    }
  });
});
