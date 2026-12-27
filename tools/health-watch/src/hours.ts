// When a mail may go out, in the school's own time: Sunday to Friday, 07:00-22:00. Never on Shabbos or Yom Tov, and on
// the day before either only until 15:00. Yom Tov as kept outside Israel.
export const DEFAULT_ZONE = "America/New_York";

export function zoneOr(timezone: string | null | undefined): string {
  // watch.snapshot() says "UTC" for a school with no settings: that is "unknown" too.
  if (!timezone || timezone === "UTC") return DEFAULT_ZONE;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return timezone;
  } catch {
    return DEFAULT_ZONE;
  }
}

const YOM_TOV: Record<string, readonly number[]> = {
  Tishri: [1, 2, 10, 15, 16, 22, 23], // Rosh Hashana, Yom Kippur, Sukkos, Shemini Atzeres and Simchas Torah
  Nisan: [15, 16, 21, 22], // Pesach
  Sivan: [6, 7], // Shavuos
};
const hebrew = new Intl.DateTimeFormat("en-u-ca-hebrew", { timeZone: "UTC", month: "long", day: "numeric" });

/** day: any moment on the civil date, at noon UTC. */
export function isYomTov(day: Date): boolean {
  const parts = hebrew.formatToParts(day);
  const month = parts.find((p) => p.type === "month")?.value ?? "";
  const date = Number(parts.find((p) => p.type === "day")?.value);
  return YOM_TOV[month]?.includes(date) ?? false;
}

export function maySend(now: number, timezone: string | null | undefined): boolean {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zoneOr(timezone),
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
  }).formatToParts(new Date(now));
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const today = new Date(Date.UTC(part("year"), part("month") - 1, part("day"), 12));
  const tomorrow = new Date(today.getTime() + 86_400_000);
  const hour = part("hour");
  if (today.getUTCDay() === 6 || isYomTov(today)) return false;
  const erev = today.getUTCDay() === 5 || isYomTov(tomorrow);
  return hour >= 7 && hour < (erev ? 15 : 22);
}
