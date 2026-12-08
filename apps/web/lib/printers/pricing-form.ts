import type { PricingConfig } from "@printio/shared";

/**
 * The admin form's price fields -> printer_profiles.pricing. Dollars per printed side ("0.02", "$0.10"), stored as
 * cents (PricingConfig). Both empty = null (no cost tracking, no amount shown). One empty = 0 for that mode.
 * `chargedTo` ("the Shluchim office") is shown on the print page for a restricted printer.
 */
export function parsePricingFields(f: { bw: string; color: string; chargedTo: string }):
  | { ok: true; value: (PricingConfig & { chargedTo?: string }) | null }
  | { ok: false; error: string } {
  const toCents = (s: string): number | null | "bad" => {
    const t = s.trim().replace(/^\$/, "");
    if (!t) return null;
    if (!/^\d{0,4}(\.\d{1,4})?$/.test(t)) return "bad";
    const n = Number(t);
    return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 100 * 100) / 100 : "bad";
  };
  const bw = toCents(f.bw);
  const color = toCents(f.color);
  if (bw === "bad" || color === "bad") return { ok: false, error: "Prices must be dollars per printed side, like 0.02." };
  const chargedTo = f.chargedTo.trim().slice(0, 80);
  if (bw === null && color === null) return { ok: true, value: null };
  return { ok: true, value: { bwPerSideCents: bw ?? 0, colorPerSideCents: color ?? 0, ...(chargedTo ? { chargedTo } : {}) } };
}
