/**
 * The words of the guided tour and of Help (components/help/). Kept apart from the components so they are easy to edit.
 */

/**
 * The guided tour is on since the owner saw its pictures and said yes (2026-12-27). The old one, switched off on
 * 2026-10-25, started by itself and covered things. While false nothing offers, starts or resumes a tour.
 * To look at it on a developer machine: NEXT_PUBLIC_PRINTIO_TOUR=1 with `next dev`.
 */
export const TOUR_ENABLED: boolean = true;

export function tourEnabled(): boolean {
  return TOUR_ENABLED || (process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_PRINTIO_TOUR === "1");
}

export type TourVariant = "student" | "admin";

export interface TourStep {
  /** One short sentence. */
  text: string;
  /**
   * What the step points at, best first: the first one that is visible on the screen is used (phone and desktop show
   * different buttons). If none is, the step is left out.
   */
  targets: string[];
}

const at = (name: string) => `[data-tour="${name}"]`;

/** Where each tour happens. It is one screen: leaving it pauses the tour until the person comes back. */
export const TOUR_HOME: Record<TourVariant, string> = { student: "/home", admin: "/admin" };

export const TOURS: Record<TourVariant, TourStep[]> = {
  student: [
    { text: "Print a file from here.", targets: [at("home-print-cta")] },
    { text: "Print from any app with its Print button. Set it up here.", targets: [at("home-setup-phone"), at("nav-devices")] },
    { text: "See if it printed.", targets: [at("nav-my-jobs")] },
    { text: "Stuck? Tap Help.", targets: [at("help-button")] },
  ],
  admin: [
    { text: "Finish these to start printing.", targets: [`${at("admin-setup")} button[aria-expanded]`] },
    { text: "Problems show up here.", targets: [at("admin-needs")] },
    { text: "Printers, people and rules are here.", targets: [at("admin-menu")] },
    { text: "Print your own file.", targets: [at("admin-print")] },
    { text: "Help is here.", targets: [at("help-button")] },
  ],
};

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
    { q: "How do I share a file to Printio on Android?", a: "Install Printio from Chrome first: open the menu, then Install app. Then open your file, press Share and choose Printio. If the file does not arrive, remove Printio from the phone and install it again." },
    { q: "Printio is not in the Share list on my phone.", a: "Printio is probably only a shortcut: its icon then has a small Chrome badge. This happens when the phone has a filter. Ask the filter company to allow webapk.googleapis.com, then remove Printio and install it again from Chrome." },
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
