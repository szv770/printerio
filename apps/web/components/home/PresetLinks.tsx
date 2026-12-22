import Link from "next/link";
import { routes } from "@/lib/routes";
import type { PrintPreset } from "@/lib/print-presets";

/** A person's own presets on Home: each opens the Print page with those choices set. */
export function PresetLinks({ presets }: { presets: PrintPreset[] }) {
  return (
    <div className="flex flex-wrap gap-2">
      {presets.map((p) => (
        <Link
          key={p.id}
          href={`${routes.print}?preset=${encodeURIComponent(p.id)}`}
          className="inline-flex min-h-10 items-center rounded-full border border-[var(--color-border)] bg-[var(--color-surface)] px-3.5 text-[14px] font-medium hover:border-[var(--color-border-strong)] focus-visible:outline-none focus-visible:shadow-[var(--ring)]"
        >
          {p.name}
        </Link>
      ))}
    </div>
  );
}
