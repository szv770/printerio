"use client";

import { useActionState, useState } from "react";
import { Badge, Button, FormError, FormSuccess, Switch } from "@/components/ui";
import { LEVEL_INFO, SUGGESTED_LEVEL, type SupportLevel } from "@/lib/support/levels";
import { allowSupportAction, declineSupportAction, setLookOnlyAction, stopSupportAction, type SupportChoiceState } from "./actions";

const initial: SupportChoiceState = {};

/** The one switch for Look only. */
export function LookSwitch({ on }: { on: boolean }) {
  const [state, action, pending] = useActionState(setLookOnlyAction, initial);
  return (
    <form action={action}>
      <Switch
        key={String(on)}
        name="look"
        label={on ? "Look only is on" : "Look only is off"}
        defaultChecked={on}
        disabled={pending}
        // Disabled fields are not sent, so submit before React marks it as pending.
        onChange={(e) => e.currentTarget.form?.requestSubmit()}
      />
      <FormError message={state.error} />
    </form>
  );
}

/** The levels that can be allowed for 24 hours, as cards, and one button. */
export function AllowForm({ levels, asked, heading }: { levels: SupportLevel[]; asked: SupportLevel | null; heading: string }) {
  const [state, action, pending] = useActionState(allowSupportAction, initial);
  const [decline, declineAction, declining] = useActionState(declineSupportAction, initial);
  const first = asked && levels.includes(asked) ? asked : levels.includes(SUGGESTED_LEVEL) ? SUGGESTED_LEVEL : levels[0]!;
  const [level, setLevel] = useState<SupportLevel>(first);
  const chosen = levels.includes(level) ? level : first;
  return (
    <div className="flex flex-col gap-3">
      <form action={action} className="flex flex-col gap-3">
        <fieldset className="grid gap-3 lg:grid-cols-2">
          <legend className="mb-2 text-base font-semibold">{heading}</legend>
          {levels.map((id) => (
            <label
              key={id}
              className="flex cursor-pointer flex-col gap-2 rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4 shadow-[var(--shadow-card)] has-[:checked]:border-[var(--color-primary)] has-[:checked]:ring-1 has-[:checked]:ring-[var(--color-primary)]"
            >
              <span className="flex flex-wrap items-center gap-2">
                <input type="radio" name="level" value={id} checked={chosen === id} onChange={() => setLevel(id)} className="h-5 w-5 shrink-0 accent-[var(--color-primary)]" />
                <span className="font-semibold">{LEVEL_INFO[id].name}</span>
                {id === SUGGESTED_LEVEL && <Badge tone="success">Suggested</Badge>}
                {id === asked && <Badge tone="accent">They asked for this</Badge>}
              </span>
              <span className="text-sm">
                <strong>They can:</strong> {LEVEL_INFO[id].can}
              </span>
              <span className="text-sm text-[var(--color-muted)]">
                <strong>They can never:</strong> {LEVEL_INFO[id].never}
              </span>
            </label>
          ))}
        </fieldset>
        <div>
          <Button type="submit" pending={pending} pendingLabel="Allowing..." className="w-full sm:w-auto">
            Allow for 24 hours
          </Button>
        </div>
        <FormError message={state.error} />
        <FormSuccess message={state.success} />
      </form>
      {asked && (
        <form action={declineAction}>
          <Button type="submit" variant="secondary" pending={declining} pendingLabel="Saying no..." className="w-full sm:w-auto">
            Not now
          </Button>
          <FormError message={decline.error} />
        </form>
      )}
    </div>
  );
}

export function StopButton() {
  const [state, action, pending] = useActionState(stopSupportAction, initial);
  return (
    <form action={action}>
      <Button type="submit" variant="danger" pending={pending} pendingLabel="Stopping..." className="w-full sm:w-auto">
        Stop now
      </Button>
      <FormError message={state.error} />
    </form>
  );
}
