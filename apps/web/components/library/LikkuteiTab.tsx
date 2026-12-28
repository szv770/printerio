"use client";

import { MAFTEIACH_CREDIT, type CartItem } from "@/lib/library/cart";
import { friendlyFileLabel, matchesQuery } from "@printio/shared/library/labels";
import type { LikkutPage } from "@printio/shared/library/mafteiach-parse";
import { likkutPageFromLabel, sieContentRange, sieForLikkut } from "@printio/shared/library/sie";
import { SIE_CREDIT, type SieEntry } from "@printio/shared/library/sie-weekly";
import { sichaRowLabel } from "./format";
import { CARD_CLASS, Credit, FileButton, JumpSelect, NoMatch, SearchBox, SkeletonRows, Stepper } from "./parts";

/** Puts a file in the booklet, or takes it out. */
export type ToggleFile = (title: string, url: string, credit?: CartItem["credit"], pages?: string) => void;

export function LikkuteiTab({
  page,
  loading,
  volume,
  onVolume,
  allSie,
  query,
  onQuery,
  chosen,
  onToggle,
}: {
  page: LikkutPage | null;
  loading: boolean;
  /** The volume shown in the switch (the one asked for while it is on its way). */
  volume: number | null;
  onVolume: (n: number) => void;
  allSie: SieEntry[];
  query: string;
  onQuery: (q: string) => void;
  chosen: (url: string) => boolean;
  onToggle: ToggleFile;
}) {
  if (!page) return loading ? <SkeletonRows label="Loading from the library..." /> : null;

  const parshiyos = page.parshiyos
    .map((p) => ({ ...p, entries: p.entries.filter((e) => matchesQuery([e.label, e.summary, p.name], query)) }))
    .filter((p) => p.entries.length > 0);
  const count = parshiyos.reduce((n, p) => n + p.entries.length, 0);
  // The English (SIE) translation of each sicha: matched by volume and page. A sicha runs until the next one starts.
  const starts = [...new Set(page.parshiyos.flatMap((p) => p.entries.map((e) => likkutPageFromLabel(e.label)).filter((n): n is number => n !== null)))].sort((a, b) => a - b);
  const englishFor = (label: string) => {
    const at = likkutPageFromLabel(label);
    const next = at === null ? null : (starts.find((n) => n > at) ?? null);
    return sieForLikkut(page.current, at, allSie, next);
  };

  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[15rem_12rem_minmax(0,1fr)]">
        {page.volumes.length > 0 && (
          <Stepper name="Volume" value={String(volume ?? page.current ?? "")} options={page.volumes.map((v) => ({ value: String(v.n), label: `Volume ${v.label}` }))} onChange={(v) => onVolume(Number(v))} />
        )}
        <JumpSelect label="Jump to a parsha" options={parshiyos.map((p, i) => ({ id: `parsha-${i}`, label: p.name }))} />
        <div className="sm:col-span-2 lg:col-span-1">
          <SearchBox value={query} onChange={onQuery} />
        </div>
      </div>

      {loading ? (
        <SkeletonRows label="Loading from the library..." />
      ) : (
        <>
          <p className="text-[13px] text-[var(--color-muted)]" role="status">
            {count} {count === 1 ? "sicha" : "sichos"}
            {query ? (count === 1 ? " matches" : " match") : " in this volume"}
          </p>
          {count === 0 && <NoMatch onClear={() => onQuery("")} />}
          {parshiyos.map((p, i) => (
            <section key={p.name} id={`parsha-${i}`} dir="rtl" aria-label={p.name} className={`${CARD_CLASS} scroll-mt-20`}>
              <h2 className="border-b border-[var(--color-border)] bg-[var(--color-surface-2)]/60 px-4 py-2.5 text-lg font-semibold">{p.name}</h2>
              <ul className="divide-y divide-[var(--color-border)]">
                {p.entries.map((e) => {
                  const english = englishFor(e.label);
                  // The original sicha first, then the English translation, then the rest in the site's own order.
                  const original = e.links.filter((l) => l.label.trim() === "שיחה");
                  const rest = e.links.filter((l) => l.label.trim() !== "שיחה");
                  const fileButton = (l: (typeof e.links)[number]) => (
                    <FileButton key={l.url} label={friendlyFileLabel(l.label)} chosen={chosen(l.url)} onToggle={() => onToggle(l.label === "שיחה" ? e.label : `${e.label} - ${friendlyFileLabel(l.label)}`.slice(0, 120), l.url, MAFTEIACH_CREDIT)} />
                  );
                  return (
                    <li key={e.id} className="px-4 py-3">
                      <h3 className="text-sm font-semibold">{sichaRowLabel(e.label, p.name)}</h3>
                      {e.summary && <p className="mt-1 line-clamp-2 text-[13px] leading-5 text-[var(--color-muted)]">{e.summary}</p>}
                      <div className="mt-2.5 flex flex-wrap gap-2">
                        {original.map(fileButton)}
                        {english.map((x) => (
                          <FileButton key={x.url} label={english.length > 1 ? `English (SIE): ${x.title}` : "English (SIE)"} chosen={chosen(x.url)} onToggle={() => onToggle(`${e.label} - English (SIE)`.slice(0, 120), x.url, SIE_CREDIT, sieContentRange(x))} />
                        ))}
                        {rest.map(fileButton)}
                        {e.links.length === 0 && english.length === 0 && (
                          <span dir="ltr" className="text-[13px] text-[var(--color-muted)]">
                            No file yet.
                          </span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </>
      )}
      <Credit>Courtesy of Mafteiach (mafteiach.app). It is printed on the contents page.</Credit>
    </div>
  );
}
