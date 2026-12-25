/** The first admin's invite: how long it works, its code, and the email to send by hand (the app sends no email). */
export const FIRST_ADMIN_INVITE_DAYS = 30;

export function newInviteCode(): string {
  return crypto.randomUUID().replace(/-/g, "").slice(0, 12);
}

export function firstAdminExpiry(now: number = Date.now()): string {
  return new Date(now + FIRST_ADMIN_INVITE_DAYS * 24 * 3600_000).toISOString();
}

export function firstAdminEmail(input: { schoolName: string; contactName?: string; email: string; url: string }): { subject: string; body: string } {
  const hello = input.contactName?.trim() ? `Hello ${input.contactName.trim()},` : "Hello,";
  return {
    subject: `Your Printio invite for ${input.schoolName}`,
    body: [
      hello,
      "",
      `${input.schoolName} is set up on Printio. You are its first administrator.`,
      "",
      "Open this link and sign in:",
      input.url,
      "",
      `Sign in with this address: ${input.email}`,
      `The link works once, for ${FIRST_ADMIN_INVITE_DAYS} days.`,
    ].join("\n"),
  };
}

export function mailtoLink(to: string, subject?: string, body?: string): string {
  const query = [subject && `subject=${encodeURIComponent(subject)}`, body && `body=${encodeURIComponent(body)}`].filter(Boolean).join("&");
  return `mailto:${encodeURIComponent(to).replace(/%40/g, "@")}${query ? `?${query}` : ""}`;
}

export function isTimeZone(value: string): boolean {
  if (!value || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}
