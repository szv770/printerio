/** The one-time "What's your name?" step after joining. */

/** True for a member who has no print code yet, i.e. someone who has just joined. Everyone who was already a member has a
 *  code (Admin > Users gave them one), so they are never asked. */
export function needsWelcome(membership: { user_code?: string | null }): boolean {
  return membership.user_code === null;
}

export type DisplayNameCheck = { ok: true; value: string } | { ok: false; error: string };

export function checkDisplayName(raw: unknown): DisplayNameCheck {
  const value = (typeof raw === "string" ? raw : "").replace(/\s+/g, " ").trim();
  if (!value) return { ok: false, error: "Type your name." };
  if (value.length > 80) return { ok: false, error: "That name is too long." };
  if (value.includes("@")) return { ok: false, error: "Type your name, not your email address." };
  if (!/\p{L}/u.test(value)) return { ok: false, error: "Use at least one letter." };
  return { ok: true, value };
}
