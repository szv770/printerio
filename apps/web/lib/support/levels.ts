/**
 * "Help from Printio" (docs/PLAN-MANY-SCHOOLS.md, support access): the three ready-made levels and the words that
 * describe them. Pure, used by both sides so the school reads exactly what the team gets.
 */
export const SUPPORT_LEVELS = ["look", "fix", "full"] as const;
export type SupportLevel = (typeof SUPPORT_LEVELS)[number];
export const SUGGESTED_LEVEL: SupportLevel = "fix";

export function isSupportLevel(value: unknown): value is SupportLevel {
  return (SUPPORT_LEVELS as readonly unknown[]).includes(value);
}

export function covers(have: SupportLevel, need: SupportLevel): boolean {
  return SUPPORT_LEVELS.indexOf(have) >= SUPPORT_LEVELS.indexOf(need);
}

export const LEVEL_INFO: Record<SupportLevel, { name: string; short: string; can: string; never: string }> = {
  look: {
    name: "Look only",
    short: "They can see how printing is set up. They cannot change anything.",
    can: "See your print servers, printers, print settings, setup progress and the print server's logs.",
    never: "Change anything, see your people, or see any job or document.",
  },
  fix: {
    name: "Fix printing",
    short: "They can also fix printers and print settings.",
    can: "Everything in Look only, plus change printers, print servers and print settings, restart things and print a test page.",
    never: "See your people, or see any job or document.",
  },
  full: {
    name: "Full help",
    short: "They can also see your people and open documents.",
    can: "Everything in Fix printing, plus see your people and the job list with document names, and open a document.",
    never: "Change anyone's role or account, or do anything not listed here.",
  },
};

export const GRANT_HOURS = 24;

/** What an admin can allow for 24 hours: more than what is allowed already. Look only adds nothing while its switch is on. */
export function offeredLevels(lookOn: boolean, current: SupportLevel | null): SupportLevel[] {
  return SUPPORT_LEVELS.filter((l) => (current ? !covers(current, l) : l !== "look" || !lookOn));
}

/** "Look only" is on until the school turns it off; this is what the school reads about it. */
export const LOOK_SHOWS = "Your print servers, printers, print settings, setup progress and whether printing is working.";
export const LOOK_NEVER = "Never your people, never a job or a document, and nothing can be changed. Names of your people are blanked out.";

/** "23 hours 5 minutes", "12 minutes", "less than a minute". */
export function timeLeft(expiresAt: string, now: Date): string {
  const minutes = Math.floor((Date.parse(expiresAt) - now.getTime()) / 60_000);
  if (!(minutes >= 1)) return "less than a minute";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const part = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  return [h ? part(h, "hour") : "", m ? part(m, "minute") : ""].filter(Boolean).join(" ");
}

/** The database does not have migration 0067 yet. */
export function isMissingSupport(error: { code?: string } | null | undefined): boolean {
  return !!error?.code && ["42P01", "42883", "PGRST202", "PGRST205"].includes(error.code);
}

/** A request the school has not answered stops showing after this long. */
export const REQUEST_DAYS = 7;
