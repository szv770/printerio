/**
 * Plain-data content for the first-login onboarding tour and the always-
 * available Help menu (components/help/HelpMenu.tsx, rendered by
 * components/help/SpotlightTour.tsx). Kept separate from the component so
 * the actual words are easy to find and edit without touching any UI logic
 * - this is the kind of content a non-engineer administrator might
 * reasonably want to tweak later.
 */

/**
 * The guided spotlight tour is switched OFF (owner decision 2026-10-25): its layout was hard to follow after the UI
 * redesign and it started by itself for every new member. The code and slides are kept; set this to true only after
 * the tour has been rebuilt and checked on real pages (every anchor, phone width included). While false, Help opens
 * the glossary directly and nothing starts, resumes or replays a tour.
 */
export const TOUR_ENABLED = false;

export interface TourSlide {
  title: string;
  body: string;
  /**
   * Stable key matching a `data-tour="<anchor>"` attribute on the real
   * element this step is talking about, somewhere in the app. Omitted for a
   * purely informational step (the welcome/closing slides) - SpotlightTour
   * renders those as a centered callout with no highlight. Also used as the
   * fallback rendering whenever an anchored element can't be found on the
   * page (not present for this role, an empty state, or still loading) -
   * SpotlightTour never points at nothing, it just centers instead.
   */
  anchor?: string;
  /**
   * The app route this step's anchor lives on (e.g. "/admin/printers").
   * When the tour advances into a step whose route differs from the
   * current page, SpotlightTour navigates there itself via next/navigation's
   * useRouter before it goes looking for the anchor. Omitted means "wherever
   * the tour already is" - true for the anchor-less welcome/closing slides,
   * which read fine on any page.
   */
  route?: string;
  /**
   * When true, this step doesn't advance on its own Next button - it waits
   * for the user to actually click the anchored element (a real click,
   * never intercepted or prevented - it still does whatever it normally
   * does) and advances right after. If the anchor can't be found for this
   * user (see `anchor` above), SpotlightTour falls back to a normal Next
   * button instead of waiting on a click that might never be possible.
   */
  clickToAdvance?: boolean;
}

/** Shown to student/staff roles (displayed as "User" - the stored role stays 'student') - the people submitting print jobs. */
export const STUDENT_TOUR: TourSlide[] = [
  {
    title: "Welcome to Printio",
    body: "This replaces walking up to a shared printer and hoping for the best. Upload a PDF, choose how it should print, and Printio routes it to the right printer for you - with a record of every job. This tour will walk you through the actual screen elements as you go - click along where it asks you to.",
    route: "/home",
  },
  {
    title: "Your quota",
    body: "If your organization sets a monthly print quota, you'll always see how much you have left right here on Home.",
    anchor: "home-quota",
    route: "/home",
  },
  {
    title: "Print a document",
    body: "Click here to start a new print job.",
    anchor: "home-print-cta",
    route: "/home",
    clickToAdvance: true,
  },
  {
    title: "Choose your file",
    body: "Pick your PDF here. Nothing uploads yet - this just reads the file in your own browser so the rest of the form can show you what you're about to print.",
    anchor: "print-file-picker",
    route: "/print",
  },
  {
    title: "Instant preview",
    body: "As soon as you choose a file, you'll see a quick preview and page count right here - no upload required just to check you picked the right document.",
    anchor: "print-preview",
    route: "/print",
  },
  {
    title: "Your printer",
    body: "This is where your job will print. If your organization has more than one printer, you'll pick between them here; with just one, it's already chosen for you.",
    anchor: "print-printer-fieldset",
    route: "/print",
  },
  {
    title: "Choose how it prints",
    body: "Tap what you want: single or double-sided, a staple in the top-left or top-right corner, or a booklet bound on the left or right edge (right is for languages like Hebrew). You can also set the number of copies and print just some pages, for example 1-5, 8. Anything that can't be combined is greyed out with a note saying why. Printio remembers your choices for next time.",
    anchor: "print-options",
    route: "/print",
  },
  {
    title: "Submit your job",
    body: "The panel at the bottom always shows how many sheets your choices will use. Some jobs need an approver's OK first (large jobs, color, etc. - your organization sets the rules), which you'll see reflected on the job's status right after you submit. When you're ready, tap Print here.",
    anchor: "print-submit-button",
    route: "/print",
  },
  {
    title: "Track your job",
    body: "Click My jobs to see everything you've ever submitted.",
    anchor: "nav-my-jobs",
    route: "/print",
    clickToAdvance: true,
  },
  {
    title: "Every job, live",
    body: "This list updates live as each job moves from approved, to sent to the printer, to printing, right up to completed.",
    anchor: "jobs-list-container",
    route: "/jobs",
  },
  {
    title: "Need a reminder?",
    body: "Click Help any time to replay this tour or look up what a term means.",
    anchor: "help-button",
    route: "/jobs",
  },
];

/** Shown to org_admin/approver roles. */
export const ADMIN_TOUR: TourSlide[] = [
  {
    title: "Welcome to Printio Admin",
    body: "You're set up as an administrator or approver. This is a quick tour of where things live and how they connect - it won't change anything, and you can replay it any time from Help. Click along where it asks you to.",
    route: "/admin",
  },
  {
    title: "Overview",
    body: "This dashboard only calls out things that need attention (pending approvals, offline agents, printers in error), not a wall of healthy stats - a quiet Overview page is a good sign.",
    anchor: "admin-overview-stats",
    route: "/admin",
  },
  {
    title: "Approvals",
    body: "Click here to open the approvals queue - jobs held for review show up here, with a live count badge in the sidebar.",
    anchor: "admin-stat-pending-approvals",
    route: "/admin",
    clickToAdvance: true,
  },
  {
    title: "Reviewing a job",
    body: "Approve or deny each job here - denying asks for a short reason, so the person who submitted it knows why.",
    anchor: "admin-approvals-queue",
    route: "/admin/approvals",
  },
  {
    title: "People",
    body: "Users (under People in the sidebar) and Groups (here) are where you manage who can print - groups are the departments/classes/cohorts that policies and quotas can target as a whole instead of one user at a time.",
    anchor: "admin-groups-panel",
    route: "/admin/groups",
  },
  {
    title: "Printers",
    body: "Printers lists every printer and its print queues (double-sided, booklet, staple and so on). Print servers, in the tabs above, are the Windows computers that send approved jobs to each one.",
    anchor: "admin-printers-panel",
    route: "/admin/printers",
  },
  {
    title: "Setting up printers for the first time",
    body: "Open Advanced, then the setup wizard. It walks through a first-time setup: plan which print queues you need, check the print server is online, then connect each one to a real Windows queue. (You can still add a single queue from this page any time.)",
    anchor: "admin-printers-wizard-link",
    route: "/admin/printers",
    clickToAdvance: true,
  },
  {
    title: "Rules: Quotas",
    body: "Monthly print limits, scoped to the whole organization, a role, a department, a group, or a single user - when someone matches more than one, the lowest limit wins.",
    anchor: "admin-quotas-panel",
    route: "/admin/quotas",
  },
  {
    title: "Rules: Policies",
    body: "The rules that decide whether a job is automatically allowed, denied, or held for approval - a DENY rule always wins first, then REQUIRE_APPROVAL, then ALLOW, then your organization's default.",
    anchor: "admin-policies-panel",
    route: "/admin/policies",
  },
  {
    title: "Reports",
    body: "Reports shows usage by user/department/printer and recently denied/failed jobs. Activity log (org admins only, in the sidebar) is a full record of every administrative action.",
    anchor: "admin-reports-stats",
    route: "/admin/reports",
  },
  {
    title: "Need a reminder?",
    body: "Click Help any time to replay this tour or look up what a term means.",
    anchor: "help-button",
    route: "/admin/reports",
  },
];

export interface HelpQuestion {
  q: string;
  a: string;
}

/** Short answers for the page the person is on. Every answer must match what the app really does. */
export const HELP_TOPICS = {
  print: [
    { q: "How do I print?", a: "Press Print, choose your file, check the choices, then press the Print button at the bottom." },
    { q: "How do I make a booklet?", a: "Choose your file, then under Booklet pick Left binding or Right binding (right is for Hebrew). To join several files, press Make a booklet from several files." },
    { q: "Why can't I press Print?", a: "It stays grey until you choose a file. It also waits while your file is being got ready, or if no printer has been added yet. A wrong number of copies or pages stops it too." },
  ],
  jobs: [
    { q: "Where are my pages?", a: "Open the job in My jobs. If it was sent to the printer, look in the printer's tray. If not, the job says where it stopped." },
    { q: "What does Waiting mean?", a: "Waiting for the printer: your job is safe and is tried again by itself. Awaiting approval: someone has to OK it before it prints." },
    { q: "How do I cancel?", a: "Press Cancel job. You can cancel until the job has been sent to the printer." },
  ],
  devices: [
    { q: "How do I set up my phone?", a: "Press Set up this phone, or Set up this computer, and follow the pictures. For another one, press I'm setting up something else." },
    { q: "Nothing printed.", a: "Look in My jobs. If your file is there, open it to see why. If it is not there, it never arrived: try another Wi-Fi, or print from this website." },
  ],
  overview: [
    { q: "What do I set up first?", a: "Follow Finish setting up at the top of the Overview page, from the top down." },
    { q: "What does \"needs attention\" mean?", a: "Something you may want to act on, such as a print server that is offline, a printer with a problem, or a job waiting for approval." },
  ],
  servers: [
    { q: "The computer shows offline.", a: "Check that the print server computer is switched on, awake and connected to the internet. It comes back by itself." },
    { q: "The printer shows a problem.", a: "Look at the printer's own screen for paper, toner or a jam. Waiting jobs are tried again by themselves. If a job stopped trying, open it and press Try again." },
    { q: "Where is the setup code?", a: "On the Print servers page, on the server's card, until the server first connects. New setup code makes a new one, and the server must then be set up again." },
  ],
  people: [
    { q: "How does someone join?", a: "Open Invites, create an invite and send them the link. They open it and sign in." },
    { q: "What can an approver do?", a: "Say yes or no to jobs waiting for approval. Their own jobs skip that step, but limits still apply to them." },
  ],
  rules: [
    { q: "What happens when two rules fit?", a: "The strictest wins: not allowed comes before needs approval, and that comes before allowed. If two limits fit one person, the lower one counts." },
    { q: "Do limits apply to admins?", a: "Not to their own prints, unless you turn off \"Admins skip approval and limits for their own prints\" in Settings." },
  ],
  general: [
    { q: "How do I print?", a: "Press Print, choose your file, check the choices, then press the Print button at the bottom." },
    { q: "Where are my jobs?", a: "Open My jobs. Each job says where it is." },
    { q: "How do I set up my phone?", a: "Open Phone & computer, press Set up this phone or computer, and follow the pictures." },
  ],
} satisfies Record<string, HelpQuestion[]>;

export type HelpTopic = keyof typeof HELP_TOPICS;

const TOPIC_PATHS: [prefix: string, topic: HelpTopic][] = [
  ["/home", "print"],
  ["/print", "print"],
  ["/jobs", "jobs"],
  ["/devices", "devices"],
  ["/admin/devices", "devices"],
  ["/admin/jobs", "jobs"],
  ["/admin/printers", "servers"],
  ["/admin/agents", "servers"],
  ["/admin/users", "people"],
  ["/admin/groups", "people"],
  ["/admin/invites", "people"],
  ["/admin/policies", "rules"],
  ["/admin/quotas", "rules"],
];

export function helpTopicFor(pathname: string): HelpTopic {
  if (pathname === "/admin") return "overview";
  return TOPIC_PATHS.find(([p]) => pathname === p || pathname.startsWith(`${p}/`))?.[1] ?? "general";
}
