/**
 * A short, plain reason from something that was thrown, for the end of an error line ("(Reason: ...)"), so a report from a
 * phone says what actually broke instead of a guess. Never more than one short line; null when there is nothing useful.
 */
export function errorReason(e: unknown, max = 140): string | null {
  const raw = e instanceof Error ? `${e.name && e.name !== "Error" ? `${e.name}: ` : ""}${e.message}` : typeof e === "string" ? e : "";
  const one = raw.replace(/\s+/g, " ").trim();
  if (!one) return null;
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

/** "<sentence> (Reason: <reason>)", or just the sentence when there is no reason. */
export function withReason(sentence: string, e: unknown): string {
  const r = errorReason(e);
  return r ? `${sentence} (Reason: ${r})` : sentence;
}
