import type { JobState } from "@printio/shared";
import { parseMayHavePrinted, parsePrinterErrorMarker, printerErrorDetail } from "@printio/shared";
import { jobWaiting } from "./job-waiting";

export type HeadlineTone = "neutral" | "live" | "success" | "warning" | "danger";

const HEADLINES: Record<JobState, { sentence: string; tone: HeadlineTone; detail?: string }> = {
  draft: { sentence: "Getting ready", tone: "neutral" },
  held: { sentence: "Waiting for your choices", tone: "warning" },
  pending_approval: { sentence: "Waiting for approval", tone: "warning" },
  approved: { sentence: "Waiting for the printer", tone: "warning" },
  denied: { sentence: "Not allowed by print rules", tone: "danger" },
  rejected: { sentence: "An approver said no", tone: "danger" },
  expired: { sentence: "This job timed out", tone: "neutral" },
  cancelled: { sentence: "This job was cancelled", tone: "neutral" },
  claimed: { sentence: "Sending to the printer", tone: "live" },
  downloading: { sentence: "Sending to the printer", tone: "live" },
  downloaded: { sentence: "Sending to the printer", tone: "live" },
  printing: { sentence: "Printing now", tone: "live" },
  submitted_to_spooler: { sentence: "Printing now", tone: "live" },
  // For a printer on the direct port Printio knows the job was SENT, not that paper is coming out yet.
  completed: { sentence: "Sent to the printer", tone: "success", detail: "It may take a few moments for the printer to start printing." },
  failed: { sentence: "It didn't print", tone: "danger" },
};

/** The Agent's completed-report words when the printer took the document but never confirmed the pages (apps/agent orchestrator). */
export const UNCONFIRMED_NOTE = "Sent to the printer; it did not confirm each page";

/** The one big plain sentence at the top of a job's page. Display only: status itself is decided elsewhere. */
export function jobHeadline(status: string, errorMessage?: string | null, printerConfirmation?: string | null): { sentence: string; tone: HeadlineTone; detail?: string } {
  // The printer reported every page finished (printer feedback on a raw port: the Agent's completed-report words).
  if (status === "completed" && printerConfirmation) {
    const m = /^Printer confirmed ([0-9]+) of ([0-9]+) pages?$/.exec(printerConfirmation.trim());
    if (m) return { sentence: "The printer finished printing", tone: "success", detail: `It reported ${m[1]} of ${m[2]} page${m[2] === "1" ? "" : "s"} done.` };
    // The printer took the file but never reported pages: it may not have printed at all (a 204-page job on 2026-12-14 printed nothing).
    if (printerConfirmation.trim() === UNCONFIRMED_NOTE)
      return {
        sentence: "Sent, but the printer didn't confirm it printed",
        tone: "warning",
        detail: "Check the printer. If nothing came out, send the job again or ask an admin for help.",
      };
  }
  // The printer itself said it needs attention (its own status message): say so, in its words.
  if (status === "failed") {
    const attention = parsePrinterErrorMarker(errorMessage);
    if (attention) return { sentence: "The printer needs attention", tone: "danger", detail: printerErrorDetail(attention) };
    const maybe = parseMayHavePrinted(errorMessage);
    if (maybe) return { sentence: "It may already have printed", tone: "warning", detail: maybe };
  }
  // A job the printer could not take right now is waiting, not failed: same headline, plus the plain reason.
  const waiting = jobWaiting(status, errorMessage);
  if (waiting) return { sentence: "Waiting for the printer", tone: "warning", detail: waiting.text };
  return (HEADLINES as Record<string, { sentence: string; tone: HeadlineTone; detail?: string }>)[status] ?? { sentence: "Status unknown", tone: "neutral" };
}
