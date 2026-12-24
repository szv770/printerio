/**
 * Plain-words explanation of why a print failed.
 *
 * `print_jobs.error_message` is whatever the print agent (or the sweep) recorded: spooler status text, a socket
 * error, sometimes a stack trace. That is useful to an administrator reading the agent log, and useless - or
 * alarming - to the teacher whose document it is, so the website never prints it raw. This maps the failures the
 * agent and the sweep are known to report onto short sentences, and falls back to a generic sentence for anything
 * it does not recognise (the full text stays in the job's event history for admins).
 *
 * Pure and dependency-free so the job page, the job list and the progress model can all share it.
 */

import { WAITING_UNAVAILABLE_TEXT, parseMayHavePrinted, parsePrinterErrorMarker, printerErrorDetail } from "@printio/shared";

const FALLBACK = "This job did not print. The printer or the print computer reported a problem.";

/**
 * The fixed list of failure kinds. Used where the recorded text must never be shown (the platform dashboard): the
 * names here are constants, so nothing captured from an error message (a queue name, a file name) can travel with them.
 */
export const FAILURE_KINDS = {
  printer_attention: "The printer needs attention (paper, jam, door or toner)",
  may_have_printed: "Not sure whether it printed",
  gave_up: "Waited too long and was given up",
  waiting: "Was waiting for the printer",
  queue_missing: "Printer queue not found on the print computer",
  computer_silent: "The print computer stopped responding",
  computer_restarted: "The print computer restarted",
  unconfirmed: "The printer did not confirm it received the job",
  timeout: "The printer took too long",
  spooler_unconfirmed: "The print computer could not confirm the printer accepted it",
  printer_problem: "The printer reported a problem",
  network: "The print computer could not reach the printer",
  download: "The print computer could not get the document",
  send: "The print computer could not send it to the printer",
  other: "Another problem",
} as const;
export type FailureKind = keyof typeof FAILURE_KINDS;

interface Rule {
  kind: FailureKind;
  test: RegExp;
  say: (match: RegExpMatchArray) => string;
}

const RULES: readonly Rule[] = [
  // The printer's own attention message from its PJL status reports (packages/shared/src/pjl-ustatus.ts): its words are sanitised.
  {
    kind: "printer_attention",
    test: /^\[printio:printer-error\b/,
    say: (m) => {
      const info = parsePrinterErrorMarker(m.input ?? m[0]);
      return info ? `The printer needs attention: ${printerErrorDetail(info)}` : FALLBACK;
    },
  },
  // The print server will not send this one again by itself: it may already be on paper.
  { kind: "may_have_printed", test: /^\[printio:may-have-printed\]/, say: (m) => parseMayHavePrinted(m.input ?? m[0]) ?? FALLBACK },
  // Written by the release route when a job waited out its window (packages/shared/src/waiting.ts): already plain words.
  { kind: "gave_up", test: /^\[printio:gave-up\]\s*([\s\S]+)$/, say: (m) => (m[1] ?? "").trim() },
  // Defensive: a waiting marker on a job that is no longer waiting must never leak raw.
  { kind: "waiting", test: /^\[printio:waiting\b[^\]]*\]/, say: () => WAITING_UNAVAILABLE_TEXT },
  {
    kind: "queue_missing",
    test: /queue ['"]([^'"\r\n]{1,80})['"] not found/i,
    say: (m) => `The printer queue "${m[1]}" was not found on the print computer. Ask an administrator to check the printer setup.`,
  },
  {
    kind: "computer_silent",
    test: /lease expired|agent likely disconnected|disconnected or crashed/i,
    say: () => "The print computer stopped responding while this job was printing, so it may not have finished.",
  },
  {
    kind: "computer_restarted",
    test: /agent restarted|could not be resumed|restarted mid/i,
    say: () => "The print computer restarted while this job was printing, so it did not finish.",
  },
  {
    kind: "unconfirmed",
    test: /all data was sent but the printer did not confirm/i,
    say: () =>
      "The document was sent, but the printer did not confirm that it received it. Look at the printer first; press Try again only if nothing came out.",
  },
  {
    kind: "timeout",
    test: /timed out|timeout/i,
    say: () => "The printer took too long to accept this job. It may be busy, offline or out of paper.",
  },
  {
    kind: "spooler_unconfirmed",
    test: /never observed on queue|could not confirm spooler|could not identify the resulting windows spooler|could_not_identify_spooler_job/i,
    say: () => "The print computer sent the job but could not confirm that the printer accepted it. Check the printer, then try again.",
  },
  {
    kind: "printer_problem",
    test: /spooler reported a failure|spooler.*(error|offline|paused|paper|jam)|printer.*(offline|error)/i,
    say: () => "The printer reported a problem (it may be offline, jammed or out of paper).",
  },
  {
    kind: "network",
    test: /econnrefused|ehostunreach|enetunreach|etimedout|enotfound|raw print|port 9100|socket|connect(ion)? (refused|failed)/i,
    say: () => "The print computer could not reach the printer. Check that the printer is on and connected to the network.",
  },
  {
    kind: "download",
    test: /download|fetch failed|signed url|403|404|file not found|no such file/i,
    say: () => "The print computer could not get your document. Try again; if it keeps happening, upload the file again.",
  },
  {
    kind: "send",
    test: /sumatra|exit code|exited with|print execution|failed to start/i,
    say: () => "The print computer could not send this document to the printer.",
  },
];

export function friendlyFailureMessage(raw: string | null | undefined): string {
  const text = (raw ?? "").trim();
  if (!text) return FALLBACK;
  for (const rule of RULES) {
    const m = text.match(rule.test);
    if (m) return rule.say(m);
  }
  return FALLBACK;
}

export function failureKind(raw: string | null | undefined): FailureKind {
  const text = (raw ?? "").trim();
  return RULES.find((r) => r.test.test(text))?.kind ?? "other";
}
