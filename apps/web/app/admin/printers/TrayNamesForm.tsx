"use client";

import { useActionState, useState } from "react";
import { narrowSuppliesSnapshot } from "@printio/shared";
import { Button, FieldLabel, FormError, FormSuccess, Input } from "@/components/ui";
import { readTrayLabels } from "@/lib/printers/home-status";
import { suggestTrayLabel, TRAY_LABEL_MAX } from "@/lib/printers/tray-labels";
import { saveTrayLabelsAction, type PrinterActionState } from "./actions";

const initialState: PrinterActionState = {};
const LEVEL_WORD = { ok: "OK", low: "Low", empty: "Empty", unknown: "Level not known" } as const;

/**
 * Names for the printer's paper trays, shown to members in the home status pill ("Ledger (11x17) is empty"). Lists the
 * trays from the agent's latest SNMP read; suggestions are placeholders until the admin fills them in and saves.
 */
export function TrayNamesForm({ printerId, supplies, trayLabels }: { printerId: string; supplies: unknown; trayLabels: unknown }) {
  const [state, formAction, pending] = useActionState(saveTrayLabelsAction, initialState);
  const snapshot = narrowSuppliesSnapshot(supplies);
  const saved = readTrayLabels(trayLabels);
  const trays = snapshot?.trays ?? [];
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(trays.map((t) => [t.key, saved[t.key] ?? ""])));
  const suggestions = Object.fromEntries(trays.map((t) => [t.key, suggestTrayLabel(t.printerName)]));
  const canFill = trays.some((t) => !values[t.key] && suggestions[t.key]);

  return (
    <div className="mb-4 rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4 text-sm">
      <h3 className="text-sm font-semibold">Paper tray names</h3>
      {trays.length === 0 ? (
        <p className="mt-1 text-[13px] text-[var(--color-muted)]">
          Tray names appear here after the agent reads the printer&apos;s trays (about a minute after it is online).
        </p>
      ) : (
        <form action={formAction} className="mt-1">
          <p className="text-[13px] text-[var(--color-muted)]">
            Members see these names when a tray is empty or low. Grey text is a guess from the printer&apos;s own tray name; it is
            not saved until you type it (or press &quot;Use suggestions&quot;) and save.
          </p>
          <input type="hidden" name="printerId" value={printerId} />
          <ul className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {trays.map((t) => (
              <li key={t.key}>
                <FieldLabel
                  htmlFor={`tray-${printerId}-${t.key}`}
                  hint={[LEVEL_WORD[t.level] + (t.percent !== null ? ` · ${t.percent}%` : ""), t.mediaName].filter(Boolean).join(" · ")}
                >
                  {t.printerName}
                </FieldLabel>
                <Input
                  id={`tray-${printerId}-${t.key}`}
                  name={`tray_${t.key}`}
                  maxLength={TRAY_LABEL_MAX}
                  value={values[t.key] ?? ""}
                  placeholder={suggestions[t.key] ?? t.printerName}
                  onChange={(e) => setValues((v) => ({ ...v, [t.key]: e.target.value }))}
                />
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm" pending={pending} pendingLabel="Saving...">
              Save tray names
            </Button>
            {canFill && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setValues((v) => Object.fromEntries(trays.map((t) => [t.key, v[t.key] || suggestions[t.key] || ""])))}
              >
                Use suggestions
              </Button>
            )}
          </div>
          <FormError message={state.error} />
          <FormSuccess message={state.success} />
        </form>
      )}
    </div>
  );
}
