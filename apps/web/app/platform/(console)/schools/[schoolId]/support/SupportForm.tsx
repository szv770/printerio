"use client";

import { useActionState, useState } from "react";
import { Button, FormError, FormSuccess } from "@/components/ui";
import type { SupportActionState } from "@/lib/platform/support-run";

type Action = (prev: SupportActionState, formData: FormData) => Promise<SupportActionState>;
const initial: SupportActionState = {};

/**
 * One server action as a small form. With `confirm`, the first press only asks; the second sends confirm=yes (the
 * action checks it too).
 */
export function SupportForm({
  action,
  submit,
  confirm,
  variant = "secondary",
  hidden,
  children,
  className = "",
}: {
  action: Action;
  submit: string;
  confirm?: string;
  variant?: "primary" | "secondary" | "danger";
  hidden?: Record<string, string>;
  children?: React.ReactNode;
  className?: string;
}) {
  const [state, formAction, pending] = useActionState(action, initial);
  const [asking, setAsking] = useState(false);
  return (
    <form action={formAction} onSubmit={() => setAsking(false)} className={`flex flex-col gap-3 ${className}`}>
      {Object.entries(hidden ?? {}).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {children}
      {confirm && <input type="hidden" name="confirm" value="yes" />}
      {asking ? (
        <div role="alert" className="flex flex-col gap-2 rounded-[var(--radius-control)] border border-[var(--color-border-strong)] p-3">
          <p className="text-sm">{confirm}</p>
          <div className="flex flex-wrap gap-2">
            <Button key="yes" type="submit" size="sm" variant="danger">
              Yes, {submit.charAt(0).toLowerCase() + submit.slice(1)}
            </Button>
            <Button key="no" type="button" size="sm" variant="secondary" onClick={() => setAsking(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div>
          {confirm ? (
            <Button key="ask" type="button" size="sm" variant={variant} pending={pending} pendingLabel="Working..." onClick={() => setAsking(true)}>
              {submit}
            </Button>
          ) : (
            <Button key="send" type="submit" size="sm" variant={variant} pending={pending} pendingLabel="Working...">
              {submit}
            </Button>
          )}
        </div>
      )}
      <FormError message={state.error} />
      <FormSuccess message={state.success} />
    </form>
  );
}
