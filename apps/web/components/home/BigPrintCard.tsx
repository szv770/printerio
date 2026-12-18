import Link from "next/link";
import { Printer } from "lucide-react";
import { routes } from "@/lib/routes";

/** The one big action on both home screens: opens the Print page (not the file picker). */
export function BigPrintCard({ tourId }: { tourId?: string }) {
  return (
    <Link
      href={routes.print}
      data-tour={tourId}
      className="flex min-h-28 items-center justify-center gap-3.5 rounded-[1.375rem] bg-[var(--color-primary)] px-6 text-[var(--color-primary-fg)] shadow-[inset_0_1px_0_rgb(255_255_255/0.2),var(--shadow-card)] transition-[background-color,transform] duration-150 hover:bg-[var(--color-primary-hover)] active:scale-[0.98] focus-visible:outline-none focus-visible:shadow-[var(--ring)] motion-reduce:transition-none motion-reduce:active:scale-100 sm:min-h-32"
    >
      <Printer className="h-9 w-9" aria-hidden="true" strokeWidth={2} />
      <span className="text-[1.625rem] font-bold tracking-[-0.02em]">Print</span>
    </Link>
  );
}
