/**
 * "See their screen together": Windows' own Quick Assist. Printio has no remote control of its own.
 * Checked 2026-12-25 against Microsoft's pages (support.microsoft.com "Solve PC problems remotely using Quick
 * Assist" and learn.microsoft.com/windows/client-management/client-tools/quick-assist): the HELPER presses "Help
 * someone", signs in with a Microsoft account and gets a code that only works for a short time; the person at the PC
 * types it, presses Submit, then Allow; control is asked for and allowed separately.
 */
export const QUICK_ASSIST_WARNING =
  "Only type a code that you asked for yourself, from someone you know. If somebody contacts you out of the blue and gives you a code, do not type it.";

export const SCHOOL_STEPS = [
  "Arrange a time with the Printio team first. You ask for help; you are on the phone with them.",
  "At the print server computer, press Ctrl + Windows key + Q. (Or press Start and type Quick Assist. If it is not there, get it free from the Microsoft Store.)",
  "Type the code they read to you in the box for the code from your helper, then press Submit.",
  "Press Allow to show them your screen.",
  "If they ask to control the computer, press Allow only if you want them to click and type. Cancel control takes it back.",
  "Press Leave when you are done, or at any moment you want to stop.",
] as const;

export const TEAM_STEPS = [
  "Phone the person who asked for help. Do not start this unasked.",
  "On your computer, press Ctrl + Windows key + Q to open Quick Assist.",
  "Press Help someone and sign in with your Microsoft account.",
  "Read them the code. It only works for a short time; get a new one if it has run out.",
  "Wait while they type it and press Allow. You can now see their screen.",
  "To click and type, press Request control. They have to allow that too.",
  "Press Leave when you are done.",
] as const;

/** What the team can send to the school. */
export const MESSAGE_FOR_SCHOOL = [
  "See your screen together (Windows Quick Assist)",
  "",
  ...SCHOOL_STEPS.map((step, i) => `${i + 1}. ${step}`),
  "",
  `Important: ${QUICK_ASSIST_WARNING}`,
  "They see whatever is on your screen, so close anything private first.",
].join("\n");
