"use client";

import { ChevronDown } from "lucide-react";
import { Badge, FormError, Spinner } from "@/components/ui";
import { friendlyFileLabel, hasEnglish, matchesQuery } from "@printio/shared/library/labels";
import type { EntrySection, ListEntry, ListPage } from "@printio/shared/library/mafteiach-parse";
import type { WaitView } from "@/lib/library/wait-flow";
import { isRtlText } from "@/lib/ui/sentences";
import type { ToggleFile } from "./LikkuteiTab";
import { CARD_CLASS, Credit, FileButton, NoMatch, SearchBox, SkeletonRows, Stepper } from "./parts";
import { WaitNotice } from "./WaitNotice";

const shortLabel = (label: string) => {
  const s = friendlyFileLabel(label);
  return s.length > 48 ? `${s.slice(0, 46)}...` : s;
};
const direction = (text: string) => (isRtlText(text) ? "rtl" : "ltr");

/** A year of maamarim, or of sichos and farbrengens: one list, each row opening in place to its files. */
export function ListTab({
  page,
  loading,
  year,
  onYear,
  open,
  entries,
  entryWaiting,
  onOpen,
  onRetryEntry,
  query,
  onQuery,
  chosen,
  onToggle,
}: {
  page: ListPage | undefined;
  loading: boolean;
  /** The year shown in the switch (the one asked for while it is on its way). */
  year: string;
  onYear: (year: string) => void;
  open: string | null;
  entries: Record<string, EntrySection[] | "loading" | string>;
  entryWaiting: Record<string, WaitView | undefined>;
  onOpen: (e: ListEntry) => void;
  onRetryEntry: (e: ListEntry) => void;
  query: string;
  onQuery: (q: string) => void;
  chosen: (url: string) => boolean;
  onToggle: ToggleFile;
}) {
  if (!page) return loading ? <SkeletonRows label="Loading from the library..." /> : null;
  const visible = page.entries.filter((e) => matchesQuery([e.heading, e.title, e.series, e.note], query));

  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-[18rem_minmax(0,1fr)]">
        <Stepper name="Year" value={year} options={page.years.map((y) => ({ value: y.year, label: y.label }))} onChange={onYear} />
        <SearchBox value={query} onChange={onQuery} />
      </div>
      {loading ? (
        <SkeletonRows label="Loading from the library..." />
      ) : visible.length === 0 ? (
        <NoMatch onClear={() => onQuery("")} />
      ) : (
        <ul className={`${CARD_CLASS} divide-y divide-[var(--color-border)]`}>
          {visible.map((e) => (
            <li key={e.path}>
              <button
                type="button"
                dir={direction(e.title || e.heading)}
                onClick={() => onOpen(e)}
                aria-expanded={open === e.path}
                className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-start hover:bg-[var(--color-surface-2)] focus-visible:outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--color-primary)]"
              >
                <span className="min-w-0 flex-1">
                  {e.heading && <span className="block text-[13px] text-[var(--color-muted)]">{e.heading}</span>}
                  <span className="block text-[15px] font-semibold">
                    {e.title} {e.note && <span className="font-normal text-[var(--color-muted)]">{e.note}</span>}
                  </span>
                  {e.series && <span className="block text-[13px] text-[var(--color-muted)]">{e.series}</span>}
                </span>
                <ChevronDown className={`h-4 w-4 shrink-0 text-[var(--color-muted)] transition-transform motion-reduce:transition-none ${open === e.path ? "rotate-180" : ""}`} aria-hidden="true" />
              </button>
              {open === e.path && (
                <div dir={direction(e.title || e.heading)} className="border-t border-[var(--color-border)] bg-[var(--color-surface-2)]/40 px-4 py-3">
                  <EntryFiles entry={e} state={entries[e.path]} waiting={entryWaiting[e.path]} onRetry={() => onRetryEntry(e)} chosen={chosen} onToggle={onToggle} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <Credit>Courtesy of Mafteiach (mafteiach.app). It is printed on the contents page.</Credit>
    </div>
  );
}

function EntryFiles({
  entry,
  state,
  waiting,
  onRetry,
  chosen,
  onToggle,
}: {
  entry: ListEntry;
  state: EntrySection[] | "loading" | string | undefined;
  waiting: WaitView | undefined;
  onRetry: () => void;
  chosen: (url: string) => boolean;
  onToggle: ToggleFile;
}) {
  if (state === "loading" || state === undefined)
    return (
      <p dir="ltr" className="flex items-center gap-2 text-sm text-[var(--color-muted)]">
        <Spinner /> Loading...
      </p>
    );
  if (waiting) return <WaitNotice view={waiting} onTryAgain={onRetry} />;
  if (typeof state === "string")
    return (
      <div dir="ltr">
        <FormError message={state} />
      </div>
    );
  if (state.length === 0)
    return (
      <p dir="ltr" className="text-sm text-[var(--color-muted)]">
        No files for this one yet.
      </p>
    );
  return (
    <div className="space-y-4">
      {state.map((s, i) => (
        <div key={`${s.title}-${i}`} dir={s.title ? direction(s.title) : undefined}>
          <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
            {s.title}
            {hasEnglish(s.groups.flatMap((g) => g.links), s.title) && <Badge tone="accent">English</Badge>}
          </p>
          {s.groups.map((g, j) => (
            <div key={`${g.label}-${j}`} className="mt-1.5">
              {g.label && <p className="text-[13px] text-[var(--color-muted)]">{g.label}</p>}
              <div className="mt-1 flex flex-wrap gap-2">
                {g.links.map((l) => (
                  <FileButton key={l.url} label={shortLabel(l.label)} chosen={chosen(l.url)} onToggle={() => onToggle(`${entry.title} - ${friendlyFileLabel(l.label)}`.slice(0, 120), l.url)} />
                ))}
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
