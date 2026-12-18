"use client";

import { useState, useTransition } from "react";
import { Plus, X } from "lucide-react";
import { MAX_PRESETS, MAX_PRESET_NAME, suggestPresetName, type PresetChoices, type PrintPreset } from "@/lib/print-presets";
import { deletePresetAction, savePresetAction } from "./preset-actions";

const CHIP =
  "inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[var(--color-border)] bg-[var(--color-surface)] px-3.5 text-[14px] font-medium hover:border-[var(--color-border-strong)] focus-visible:outline-none focus-visible:shadow-[var(--ring)] disabled:opacity-60";

/**
 * Saved presets on the Print page (each person's own): one tap sets every choice, "Save these settings" keeps the current
 * ones under a name, Edit shows a remove button on each.
 */
export function PresetBar({
  initial,
  current,
  onApply,
}: {
  initial: PrintPreset[];
  /** The page's choices right now, read when Save is pressed. */
  current: () => PresetChoices;
  onApply: (preset: PrintPreset) => void;
}) {
  const [presets, setPresets] = useState(initial);
  const [naming, setNaming] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function save() {
    const name = naming;
    setError(null);
    startTransition(async () => {
      const r = await savePresetAction({ name, settings: current() });
      if (!r.ok) return setError(r.error);
      if (r.preset) setPresets((p) => [...p, r.preset!]);
      setNaming(null);
      setNote("Saved.");
    });
  }

  function remove(id: string) {
    setError(null);
    startTransition(async () => {
      const r = await deletePresetAction(id);
      if (!r.ok) return setError(r.error);
      setPresets((p) => {
        const next = p.filter((x) => x.id !== id);
        if (next.length === 0) setEditing(false);
        return next;
      });
    });
  }

  return (
    <div className="flex flex-col gap-2" data-testid="preset-bar">
      <div className="flex items-baseline justify-between">
        <p className="text-sm font-medium">Presets</p>
        {presets.length > 0 && naming === null && (
          <button type="button" onClick={() => setEditing((e) => !e)} className="text-[13px] font-medium text-[var(--color-primary)] hover:underline">
            {editing ? "Done" : "Edit"}
          </button>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {presets.map((p) =>
          editing ? (
            <button key={p.id} type="button" disabled={pending} onClick={() => remove(p.id)} className={CHIP} aria-label={`Remove preset ${p.name}`}>
              {p.name}
              <X className="h-4 w-4 text-[var(--color-danger)]" aria-hidden="true" />
            </button>
          ) : (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                onApply(p);
                setNote(`Using "${p.name}".`);
              }}
              className={CHIP}
            >
              {p.name}
            </button>
          ),
        )}
        {!editing && naming === null && presets.length < MAX_PRESETS && (
          <button
            type="button"
            onClick={() => {
              setNote(null);
              setNaming(suggestPresetName(current()));
            }}
            className={`${CHIP} border-dashed text-[var(--color-muted)]`}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Save these settings
          </button>
        )}
      </div>
      {naming !== null && (
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="preset-name" className="sr-only">
            Preset name
          </label>
          <input
            id="preset-name"
            value={naming}
            maxLength={MAX_PRESET_NAME}
            onChange={(e) => setNaming(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                save();
              }
            }}
            autoFocus
            className="min-h-10 min-w-0 flex-1 rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 text-[15px] focus-visible:outline-none focus-visible:shadow-[var(--ring)]"
          />
          <button type="button" onClick={save} disabled={pending} className="inline-flex min-h-10 items-center rounded-full bg-[var(--color-primary)] px-4 text-[14px] font-semibold text-[var(--color-primary-fg)] hover:bg-[var(--color-primary-hover)] focus-visible:outline-none focus-visible:shadow-[var(--ring)] disabled:opacity-60">
            {pending ? "Saving..." : "Save"}
          </button>
          <button type="button" onClick={() => setNaming(null)} className={CHIP}>
            Cancel
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-[13px] text-[var(--color-danger)]">
          {error}
        </p>
      )}
      {note && !error && (
        <p role="status" className="text-[13px] text-[var(--color-muted)]">
          {note}
        </p>
      )}
    </div>
  );
}
