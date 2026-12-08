import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

type Client = SupabaseClient<Database>;

export const PRINTER_NOT_ALLOWED_MESSAGE = "You are not on the list of people who can use this printer. Ask the person who manages it.";

/**
 * May this member print to this printer? (migration 0058). An unrestricted printer: everyone in its school. A restricted
 * one: only members listed in printer_access (role member or manager). Org admins are NOT let through automatically:
 * the owner is "just another allowed member" there. Pass the SERVICE-ROLE client: this is the server's own check, made
 * whatever the member's RLS shows. Fails closed: any read error on a restricted (or unreadable) printer means no.
 */
export async function canUsePrinter(client: Client, args: { printerId: string; userId: string; organizationId: string }): Promise<boolean> {
  try {
    const { data: printer, error } = await client.from("printers").select("id, organization_id, restricted").eq("id", args.printerId).maybeSingle();
    if (error || !printer || printer.organization_id !== args.organizationId) return false;
    if (!printer.restricted) return true;
    return await hasPrinterAccess(client, args);
  } catch {
    return false;
  }
}

/** Is the member listed for this printer (printer_access, role member or manager)? Fails closed. */
export async function hasPrinterAccess(client: Client, args: { printerId: string; userId: string; organizationId: string }): Promise<boolean> {
  try {
    const { data: row, error } = await client
      .from("printer_access")
      .select("user_id")
      .eq("printer_id", args.printerId)
      .eq("user_id", args.userId)
      .eq("organization_id", args.organizationId)
      .maybeSingle();
    return !error && !!row;
  } catch {
    return false;
  }
}

/** Is this member a manager of this printer (may add and remove its allowed members)? Fails closed. */
export async function isPrinterManager(client: Client, args: { printerId: string; userId: string; organizationId: string }): Promise<boolean> {
  try {
    const { data, error } = await client
      .from("printer_access")
      .select("role")
      .eq("printer_id", args.printerId)
      .eq("user_id", args.userId)
      .eq("organization_id", args.organizationId)
      .maybeSingle();
    return !error && data?.role === "manager";
  } catch {
    return false;
  }
}

/** Shown under the printer's name on the print page when it has per-page pricing. Null = no pricing, show no amount. */
export function chargeEstimateCents(input: {
  printedSides: number | null;
  colorMode: "bw" | "color";
  pricing: { bwPerSideCents?: number; colorPerSideCents?: number } | null;
}): number | null {
  const { printedSides, pricing } = input;
  if (!pricing || printedSides === null || printedSides < 1) return null;
  const per = input.colorMode === "color" ? pricing.colorPerSideCents : pricing.bwPerSideCents;
  if (typeof per !== "number" || !Number.isFinite(per) || per <= 0) return null;
  return Math.round(printedSides * per);
}

/** printer_profiles.pricing (jsonb, untrusted shape) -> what the print form needs. Null when no usable price is set. */
export function pricingForForm(raw: unknown): { bwPerSideCents?: number; colorPerSideCents?: number; chargedTo?: string } | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const v = raw as Record<string, unknown>;
  const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? x : undefined);
  const out = {
    ...(num(v.bwPerSideCents) !== undefined ? { bwPerSideCents: num(v.bwPerSideCents) } : {}),
    ...(num(v.colorPerSideCents) !== undefined ? { colorPerSideCents: num(v.colorPerSideCents) } : {}),
    ...(typeof v.chargedTo === "string" && v.chargedTo.trim() ? { chargedTo: v.chargedTo.trim().slice(0, 80) } : {}),
  };
  return Object.keys(out).length > 0 ? out : null;
}

export function formatDollars(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}
