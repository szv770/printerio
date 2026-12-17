"use client";

import { useActionState } from "react";
import { Button, Card, CardBody, Field, FormError, FormSuccess, Input, Select, Switch } from "@/components/ui";
import {
  addPrinterMemberAction,
  removePrinterMemberAction,
  savePrinterAccessSettingsAction,
  savePrinterBigJobLimitsAction,
  setPrinterManagerAction,
  type PrinterAccessState,
} from "./actions";

const initial: PrinterAccessState = {};

export function PrinterAccessEditor({
  printerId,
  isAdmin,
  accessMode,
  visibleToAll,
  onList,
  others,
  bigJob,
}: {
  printerId: string;
  isAdmin: boolean;
  accessMode: "everyone" | "restricted";
  visibleToAll: boolean;
  onList: { userId: string; name: string; isManager: boolean }[];
  others: { userId: string; name: string; isAdmin: boolean }[];
  /** This printer's own big-job limits (null = none) and the organization's, shown as the default. */
  bigJob: { bw: number | null; color: number | null; orgBw: number; orgColor: number };
}) {
  const [limitsState, saveLimits, savingLimits] = useActionState(savePrinterBigJobLimitsAction, initial);
  const [settingsState, saveSettings, savingSettings] = useActionState(savePrinterAccessSettingsAction, initial);
  const [addState, add, adding] = useActionState(addPrinterMemberAction, initial);
  const [rowState, rowAction, rowPending] = useActionState(
    (prev: PrinterAccessState, fd: FormData) => (fd.get("op") === "manager" ? setPrinterManagerAction(prev, fd) : removePrinterMemberAction(prev, fd)),
    initial,
  );

  return (
    <div className="flex max-w-2xl flex-col gap-4">
      {isAdmin && (
        <Card>
          <CardBody>
            <form action={saveSettings} className="flex flex-col gap-4">
              <input type="hidden" name="printerId" value={printerId} />
              <Field label="Who can print" htmlFor="accessMode">
                <Select id="accessMode" name="accessMode" defaultValue={accessMode}>
                  <option value="everyone">Everyone in the organization</option>
                  <option value="restricted">Only the people on the list below (and administrators)</option>
                </Select>
              </Field>
              <Switch
                name="visibleToAll"
                label="Everyone else can see it (but not print)"
                description="Off: people not on the list do not see this printer at all. On: they see it greyed out with 'Ask a printer manager'."
                defaultChecked={visibleToAll}
              />
              <div className="flex items-center gap-3">
                <Button type="submit" disabled={savingSettings}>
                  Save
                </Button>
                <FormError message={settingsState.error} />
                <FormSuccess message={settingsState.success} />
              </div>
            </form>
          </CardBody>
        </Card>
      )}

      <Card>
        <CardBody>
          <h2 className="mb-3 text-base font-semibold">On the list ({onList.length})</h2>
          {onList.length === 0 && <p className="text-sm text-[var(--color-muted)]">Nobody yet. Administrators can always print.</p>}
          <ul className="flex flex-col divide-y divide-[var(--color-border)]">
            {onList.map((p) => (
              <li key={p.userId} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span>
                  {p.name}
                  {p.isManager && <span className="ml-2 text-xs text-[var(--color-muted)]">Printer manager</span>}
                </span>
                <span className="flex items-center gap-2">
                  {isAdmin && (
                    <form action={rowAction}>
                      <input type="hidden" name="printerId" value={printerId} />
                      <input type="hidden" name="userId" value={p.userId} />
                      <input type="hidden" name="op" value="manager" />
                      <input type="hidden" name="isManager" value={String(!p.isManager)} />
                      <Button type="submit" variant="secondary" size="sm" disabled={rowPending}>
                        {p.isManager ? "Make plain member" : "Make manager"}
                      </Button>
                    </form>
                  )}
                  {(isAdmin || !p.isManager) && (
                    <form action={rowAction}>
                      <input type="hidden" name="printerId" value={printerId} />
                      <input type="hidden" name="userId" value={p.userId} />
                      <input type="hidden" name="op" value="remove" />
                      <Button type="submit" variant="secondary" size="sm" disabled={rowPending}>
                        Remove
                      </Button>
                    </form>
                  )}
                </span>
              </li>
            ))}
          </ul>
          <FormError message={rowState.error} />
          <FormSuccess message={rowState.success} />
        </CardBody>
      </Card>

      <Card>
        <CardBody>
          <form action={add} className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="printerId" value={printerId} />
            <div className="min-w-56 flex-1">
              <Field label="Add a person" htmlFor="userId">
                <Select id="userId" name="userId" defaultValue="">
                  <option value="" disabled>
                    Choose…
                  </option>
                  {others.map((p) => (
                    <option key={p.userId} value={p.userId}>
                      {p.name}
                      {p.isAdmin ? " (administrator, can already print)" : ""}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <Button type="submit" disabled={adding || others.length === 0}>
              Add
            </Button>
          </form>
          <FormError message={addState.error} />
          <FormSuccess message={addState.success} />
        </CardBody>
      </Card>

      <Card>
        <CardBody>
          <form action={saveLimits} className="flex flex-col gap-4">
            <input type="hidden" name="printerId" value={printerId} />
            <div>
              <h2 className="text-base font-semibold">Big jobs on this printer</h2>
              <p className="mt-1 text-sm text-[var(--color-muted)]">
                A job over this many sheets asks &quot;Yes, print it?&quot; first. Leave a box empty to use the organization&apos;s limit (
                {bigJob.orgBw.toLocaleString()} black and white, {bigJob.orgColor.toLocaleString()} colour). If both are set, the lower one asks first.
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Black and white (sheets)" htmlFor="bigJobBwSheets">
                <Input id="bigJobBwSheets" name="bigJobBwSheets" inputMode="numeric" defaultValue={bigJob.bw ?? ""} placeholder={String(bigJob.orgBw)} />
              </Field>
              <Field label="Colour (sheets)" htmlFor="bigJobColorSheets">
                <Input id="bigJobColorSheets" name="bigJobColorSheets" inputMode="numeric" defaultValue={bigJob.color ?? ""} placeholder={String(bigJob.orgColor)} />
              </Field>
            </div>
            <div className="flex items-center gap-3">
              <Button type="submit" disabled={savingLimits}>
                Save
              </Button>
              <FormError message={limitsState.error} />
              <FormSuccess message={limitsState.success} />
            </div>
          </form>
        </CardBody>
      </Card>
    </div>
  );
}
