/** The /apply form: its fields, limits and checks. Pure, so the server action and the tests share it. */
export const APPLY_LIMITS = {
  schoolName: 120,
  contactName: 100,
  email: 254,
  phone: 30,
  note: 1000,
  people: 100_000,
  printers: 1000,
} as const;

export const APPLY_FIELDS = ["schoolName", "contactName", "email", "phone", "people", "printers", "note"] as const;
export type ApplyField = (typeof APPLY_FIELDS)[number];
export type ApplyValues = Record<ApplyField, string> & { agree: boolean };
export type ApplyErrors = Partial<Record<ApplyField | "agree", string>>;

export interface Application {
  school_name: string;
  contact_name: string;
  email: string;
  phone: string | null;
  people_estimate: number;
  printers_estimate: number;
  note: string | null;
}

export const EMAIL_PATTERN = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:.]{2,}$/;

/** One line: no control characters, runs of spaces made one. */
const line = (value: string) => value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
/** A note: keeps its line breaks. */
const block = (value: string) => value.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "").trim();

export function readApplyValues(formData: FormData): ApplyValues {
  // Cut well above every limit, so a huge field is refused by its own message and never echoed back whole.
  const get = (name: ApplyField) => String(formData.get(name) ?? "").slice(0, 2000);
  return {
    schoolName: get("schoolName"),
    contactName: get("contactName"),
    email: get("email"),
    phone: get("phone"),
    people: get("people"),
    printers: get("printers"),
    note: get("note"),
    agree: formData.get("agree") === "on",
  };
}

export function checkApplication(values: ApplyValues): { ok: true; application: Application } | { ok: false; errors: ApplyErrors } {
  const errors: ApplyErrors = {};
  const schoolName = line(values.schoolName);
  const contactName = line(values.contactName);
  const email = values.email.trim().toLowerCase();
  const phone = line(values.phone);
  const note = block(values.note);

  if (!schoolName) errors.schoolName = "Enter the school's name.";
  else if (schoolName.length > APPLY_LIMITS.schoolName) errors.schoolName = `Keep it under ${APPLY_LIMITS.schoolName} letters.`;
  if (!contactName) errors.contactName = "Enter your name.";
  else if (contactName.length > APPLY_LIMITS.contactName) errors.contactName = `Keep it under ${APPLY_LIMITS.contactName} letters.`;
  if (!email) errors.email = "Enter your email.";
  else if (email.length > APPLY_LIMITS.email || !EMAIL_PATTERN.test(email)) errors.email = "That does not look like an email address.";
  if (phone && (phone.length > APPLY_LIMITS.phone || !/^\+?[0-9 ().-]{5,}$/.test(phone))) errors.phone = "Use digits only, or leave it empty.";

  const count = (raw: string, max: number) => {
    const text = raw.trim().replace(/,/g, "");
    const n = /^\d{1,7}$/.test(text) ? Number(text) : NaN;
    return n >= 1 && n <= max ? n : null;
  };
  const people = count(values.people, APPLY_LIMITS.people);
  const printers = count(values.printers, APPLY_LIMITS.printers);
  if (people === null) errors.people = "Enter a number, for example 40.";
  if (printers === null) errors.printers = "Enter a number, for example 2.";
  if (note.length > APPLY_LIMITS.note) errors.note = `Keep it under ${APPLY_LIMITS.note} letters.`;
  if (!values.agree) errors.agree = "Tick the box to go on.";

  if (Object.keys(errors).length > 0 || people === null || printers === null) return { ok: false, errors };
  return {
    ok: true,
    application: {
      school_name: schoolName,
      contact_name: contactName,
      email,
      phone: phone || null,
      people_estimate: people,
      printers_estimate: printers,
      note: note || null,
    },
  };
}
