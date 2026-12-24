/**
 * "Never print twice, never print a cancelled job": the two markers the web app and the print server share. Both live
 * in `print_jobs.error_message` (no migration).
 *
 *  - Sending mark: a direct-port job stays `claimed` while its bytes are sent (so it can still be released if the
 *    printer is off). Just before the first byte the Agent asks to add this mark; from then on the job cannot be
 *    cancelled. It is a SUFFIX, so a waiting marker in front of it keeps its counters.
 *  - May-have-printed: a `failed` job the Agent will not send again by itself, because it may already be on paper.
 *    The web app never re-queues it automatically; only a person's "Try again" does.
 */

const SENDING_MARK = "[printio:sending]";
const MAY_HAVE_PRINTED_PREFIX = "[printio:may-have-printed]";

export function hasSendingMark(message: string | null | undefined): boolean {
  return typeof message === "string" && message.endsWith(SENDING_MARK);
}

export function withSendingMark(message: string | null | undefined): string {
  if (hasSendingMark(message)) return message as string;
  return message ? `${message} ${SENDING_MARK}` : SENDING_MARK;
}

export function formatMayHavePrinted(text: string): string {
  return `${MAY_HAVE_PRINTED_PREFIX} ${text}`;
}

/** The plain sentence, or null when the message is something else. */
export function parseMayHavePrinted(message: string | null | undefined): string | null {
  if (typeof message !== "string") return null;
  const t = message.trim();
  if (!t.startsWith(MAY_HAVE_PRINTED_PREFIX)) return null;
  return t.slice(MAY_HAVE_PRINTED_PREFIX.length).trim() || null;
}
