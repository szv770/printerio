/**
 * "What do I still have to do before this system actually prints anything?" -
 * the ordered setup checklist shown on Admin -> Overview until it's finished.
 *
 * Admin -> Overview is deliberately problem-first (see app/admin/page.tsx):
 * it shows pending approvals, offline agents, printers in error. On a
 * brand-new organization every one of those counters is legitimately zero, so
 * the very first thing a new administrator saw was a grid of five zeroes and
 * no indication of what to do next - the healthiest-looking possible rendering
 * of a completely unusable system. This turns that same emptiness into the
 * ordered list of steps that actually gets a job onto paper.
 *
 * Pure data: no queries, no JSX, so the ordering/completion rules are
 * unit-testable and the page just renders whatever comes back.
 */

export interface SetupCounts {
  agents: number;
  /** Agents that have heartbeated recently enough to count as online. */
  onlineAgents: number;
  printers: number;
  /** printer_profiles rows - the actual Windows-queue mappings a job needs. */
  printerProfiles: number;
  /** organization_members rows, including the admin reading this. */
  members: number;
  policies: number;
  quotas: number;
}

export interface SetupStep {
  id: string;
  title: string;
  /** One sentence on what to do, written for someone who has not read the docs. */
  description: string;
  /** Route key from lib/routes.ts - the page that step is done on. */
  href: string;
  done: boolean;
  /** Recommended rather than required: the system prints without it. */
  optional?: boolean;
}

/**
 * `routes` values are passed in rather than imported so this module stays
 * dependency-free and testable; app/admin/page.tsx supplies them.
 */
export interface SetupRoutes {
  agents: string;
  printersSetup: string;
  users: string;
  policies: string;
  printers?: string;
  invites?: string;
}

/** What only the card itself looks up (lib/admin-setup-facts.ts), on top of the Overview page's counts. */
export interface SetupFacts {
  /** Jobs that reached a printer. */
  completedJobs: number;
  invitations: number;
}

export function setupChecklist(counts: SetupCounts, routes: SetupRoutes): SetupStep[] {
  const printers = routes.printers ?? "/admin/printers";
  return [
    {
      id: "connect_server",
      title: "Connect your print server",
      description: "The Windows computer that sends jobs to your printer. Its setup code is shown there.",
      href: routes.agents,
      done: counts.onlineAgents > 0,
    },
    {
      id: "add_printer",
      title: "Add your printer",
      description: "Tell Printio which printer to use and what it can do.",
      href: printers,
      done: counts.printers > 0 && counts.printerProfiles > 0,
    },
    {
      id: "test_print",
      title: "Print a test page",
      description: "Press Send test print on your printer, then check the paper.",
      href: printers,
      done: false,
      optional: true,
    },
    {
      id: "invite_users",
      title: "Invite people",
      description: "Send an invite link to everyone who will print.",
      href: routes.invites ?? "/admin/invites",
      done: counts.members > 1,
    },
    {
      id: "rules",
      title: "Set limits and approvals",
      description: "Choose monthly limits and which prints need a yes first.",
      href: routes.policies,
      done: counts.policies > 0 || counts.quotas > 0,
      optional: true,
    },
  ];
}

export function applySetupFacts(steps: SetupStep[], facts: SetupFacts): SetupStep[] {
  return steps.map((step) => {
    if (step.id === "test_print") return { ...step, done: facts.completedJobs > 0 };
    if (step.id === "invite_users") return { ...step, done: step.done || facts.invitations > 0 };
    return step;
  });
}

/** True once every required (non-optional) step is done - the point at which
 *  the checklist stops being shown at all. */
export function isSetupComplete(steps: SetupStep[]): boolean {
  return steps.every((step) => step.done || step.optional);
}

/** "2 of 5" progress, counting every step including the optional ones so the
 *  number matches what the reader can see on screen. */
export function setupProgress(steps: SetupStep[]): { done: number; total: number } {
  return { done: steps.filter((s) => s.done).length, total: steps.length };
}

/** The first thing still worth doing - required steps first, in order, then
 *  any optional leftovers. Used to point the admin at one next action rather
 *  than a wall of five. */
export function nextSetupStep(steps: SetupStep[]): SetupStep | null {
  return steps.find((s) => !s.done && !s.optional) ?? steps.find((s) => !s.done) ?? null;
}
