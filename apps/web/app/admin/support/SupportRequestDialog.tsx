"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Button, FormError } from "@/components/ui";
import { routes } from "@/lib/routes";
import { LEVEL_INFO, offeredLevels, SUGGESTED_LEVEL, type SupportLevel } from "@/lib/support/levels";
import type { OpenRequest } from "@/lib/support/open-request";
import { allowSupportAction, declineSupportAction, type SupportChoiceState } from "./actions";

const initial: SupportChoiceState = {};

/**
 * The pop-up when the team asks for more access. A native modal dialog: focus stays inside, Escape closes it without
 * answering (it comes back on the next page), "Not now" declines that request for good.
 */
export function SupportRequestDialog({ request, lookOn }: { request: OpenRequest; lookOn: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const pathname = usePathname();
  const [allowed, allow, allowing] = useActionState(allowSupportAction, initial);
  const [declined, decline, declining] = useActionState(declineSupportAction, initial);
  const levels = offeredLevels(lookOn, null);
  const [level, setLevel] = useState<SupportLevel>(levels.includes(request.level) ? request.level : SUGGESTED_LEVEL);
  const done = !!allowed.success || !!declined.success;
  // The page itself already shows the request.
  const show = !done && pathname !== routes.adminSupport;

  useEffect(() => {
    const dialog = ref.current;
    if (show && dialog && !dialog.open) {
      dialog.showModal();
      // Start on the preselected level, not on the first one.
      dialog.querySelector<HTMLInputElement>("input:checked")?.focus();
    }
  }, [show]);

  if (!show) return null;
  return (
    <dialog
      ref={ref}
      aria-labelledby="support-ask-title"
      className="m-auto max-h-[90dvh] w-[min(32rem,calc(100vw-1.5rem))] overflow-y-auto rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-surface)] p-5 text-[var(--color-text)] shadow-[var(--shadow-card)] backdrop:bg-black/50"
    >
      <h2 id="support-ask-title" className="text-lg font-semibold">
        The Printio team asks to help
      </h2>
      <p className="mt-1 text-xs text-[var(--color-muted)]">{request.who}</p>
      <p className="mt-2 break-words text-sm">&quot;{request.reason}&quot;</p>
      <form action={allow} className="mt-4 flex flex-col gap-2">
        <fieldset className={`grid gap-2 ${levels.length === 2 ? "sm:grid-cols-2" : ""}`}>
          <legend className="sr-only">How much help to allow</legend>
          {levels.map((id) => (
            <label key={id} className="flex cursor-pointer gap-3 rounded-[var(--radius-control)] border border-[var(--color-border)] p-3 has-[:checked]:border-[var(--color-primary)]">
              <input type="radio" name="level" value={id} checked={level === id} onChange={() => setLevel(id)} className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--color-primary)]" />
              <span className="text-sm">
                <span className="block font-semibold">{LEVEL_INFO[id].name}</span>
                <span className="block text-[13px] text-[var(--color-muted)]">{LEVEL_INFO[id].short}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <Button type="submit" pending={allowing} pendingLabel="Allowing..." className="mt-2 w-full">
          Allow for 24 hours
        </Button>
        <FormError message={allowed.error} />
      </form>
      <form action={decline} className="mt-2">
        <Button type="submit" variant="secondary" pending={declining} pendingLabel="Closing..." className="w-full">
          Not now
        </Button>
        <FormError message={declined.error} />
      </form>
    </dialog>
  );
}
