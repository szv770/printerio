"use client";

import { useActionState, useState } from "react";
import { Button, Card, FieldLabel, FormError, FormSuccess } from "@/components/ui";
import { decideApplicationAction, newFirstAdminInviteAction, saveTeamNoteAction, setTakingApplicationsAction, type ApplicationActionState } from "./actions";

const initial: ApplicationActionState = {};

export function TakingSwitch({ taking }: { taking: boolean }) {
  const [state, action, pending] = useActionState(setTakingApplicationsAction, initial);
  return (
    <form action={action}>
      <input type="hidden" name="taking" value={taking ? "no" : "yes"} />
      <Button type="submit" variant={taking ? "secondary" : "primary"} pending={pending} pendingLabel="Saving...">
        {taking ? "Turn off" : "Turn on"}
      </Button>
      <FormError message={state.error} />
    </form>
  );
}

export function DecisionButton({ applicationId, decision }: { applicationId: string; decision: "decline" | "undo" }) {
  const [state, action, pending] = useActionState(decideApplicationAction, initial);
  return (
    <form action={action}>
      <input type="hidden" name="applicationId" value={applicationId} />
      <input type="hidden" name="decision" value={decision} />
      <Button type="submit" variant={decision === "decline" ? "outline-danger" : "secondary"} pending={pending} pendingLabel="Saving...">
        {decision === "decline" ? "Decline" : "Undo decline"}
      </Button>
      <FormError message={state.error} />
    </form>
  );
}

export function NewInviteButton({ applicationId }: { applicationId: string }) {
  const [state, action, pending] = useActionState(newFirstAdminInviteAction, initial);
  return (
    <form action={action}>
      <input type="hidden" name="applicationId" value={applicationId} />
      <p className="mb-2 text-sm">The first admin&apos;s invite has run out.</p>
      <Button type="submit" variant="secondary" pending={pending} pendingLabel="Making...">
        Make a new invite link
      </Button>
      <FormError message={state.error} />
      <FormSuccess message={state.success} />
    </form>
  );
}

export function TeamNote({ applicationId, note }: { applicationId: string; note: string }) {
  const [state, action, pending] = useActionState(saveTeamNoteAction, initial);
  const [text, setText] = useState(note);
  return (
    <Card>
      <form action={action}>
        <input type="hidden" name="applicationId" value={applicationId} />
        <FieldLabel htmlFor="note" hint="only the team sees this">
          Private note
        </FieldLabel>
        <textarea
          id="note"
          name="note"
          rows={3}
          maxLength={2000}
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="block w-full rounded-[var(--radius-control)] border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-3 py-2 text-sm text-[var(--color-text)] focus-visible:shadow-[var(--ring)] focus-visible:outline-none"
        />
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <Button type="submit" size="sm" variant="secondary" pending={pending} pendingLabel="Saving...">
            Save note
          </Button>
          <FormSuccess message={state.success} />
        </div>
        <FormError message={state.error} />
      </form>
    </Card>
  );
}
