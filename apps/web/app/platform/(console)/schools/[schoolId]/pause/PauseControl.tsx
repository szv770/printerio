"use client";

import { useActionState, useState } from "react";
import { Button, Card, FormError } from "@/components/ui";
import { LocalTime } from "@/app/(dashboard)/jobs/LocalTime";
import type { SchoolPauseInfo } from "@/lib/platform/pause";
import { pauseSchoolAction, resumeSchoolAction, type PauseState } from "./actions";

const initial: PauseState = {};

/** Pause / resume on a school's page. Shown to the Owner and Developers only; the actions check that again. */
export function PauseControl({ schoolId, pause, startConfirming = false }: { schoolId: string; pause: SchoolPauseInfo; startConfirming?: boolean }) {
  const [confirming, setConfirming] = useState(startConfirming);
  const [pauseState, pauseAction, pausing] = useActionState(async (prev: PauseState, data: FormData) => {
    const next = await pauseSchoolAction(prev, data);
    setConfirming(false);
    return next;
  }, initial);
  const [resumeState, resumeAction, resuming] = useActionState(resumeSchoolAction, initial);

  if (pause.state === "needs-update" || pause.state === "error") {
    return (
      <Card>
        <p className="text-sm">{pause.state === "needs-update" ? "Pausing a school needs a database update (0068) first." : "Could not read whether this school is paused."}</p>
      </Card>
    );
  }

  if (pause.state === "paused") {
    return (
      <Card className="border-[var(--color-warning)]">
        <h2 className="text-base font-semibold">Printing is paused</h2>
        <p className="mt-1 text-sm">
          Since <LocalTime iso={pause.at} />
          {pause.by ? `, by ${pause.by}` : ""}. No new prints are taken.
        </p>
        <form action={resumeAction} className="mt-3">
          <input type="hidden" name="schoolId" value={schoolId} />
          <Button type="submit" pending={resuming} pendingLabel="Turning on...">
            Resume printing
          </Button>
        </form>
        <FormError message={resumeState.error} />
      </Card>
    );
  }

  return (
    <div>
      {!confirming ? (
        <Button type="button" variant="outline-danger" onClick={() => setConfirming(true)}>
          Pause this school
        </Button>
      ) : (
        <Card className="border-[var(--color-danger)]">
          <h2 className="text-base font-semibold">Pause this school?</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
            <li>Nobody there can send a new print: not from the website, a phone or a computer. Test pages stop too.</li>
            <li>Jobs already sent still print.</li>
            <li>People can still sign in and see their jobs. They are told printing is paused.</li>
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            <form action={pauseAction}>
              <input type="hidden" name="schoolId" value={schoolId} />
              <Button type="submit" variant="danger" pending={pausing} pendingLabel="Pausing...">
                Yes, pause printing
              </Button>
            </form>
            <Button type="button" variant="secondary" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </div>
        </Card>
      )}
      <FormError message={pauseState.error} />
    </div>
  );
}
