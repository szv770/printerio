/** The parts of the library, in the order shown. Kept out of the client component so the page (on the server) can read ?part= too. */

export type Part = "daily" | "likkutei" | "maamorim" | "all" | "sie";

export const PARTS: ReadonlyArray<{ value: Part; label: string }> = [
  { value: "daily", label: "Chitas & Rambam" },
  { value: "likkutei", label: "Likkutei Sichos" },
  { value: "maamorim", label: "Maamarim" },
  { value: "all", label: "Farbrengens" },
  { value: "sie", label: "In English" },
];

/** The part named in the address (?part=...), or null when it names none. */
export function partFromSearch(value: string | null | undefined): Part | null {
  return PARTS.find((p) => p.value === value)?.value ?? null;
}
