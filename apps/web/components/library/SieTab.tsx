"use client";

import { Button, FormError } from "@/components/ui";
import { groupSie, sieContentRange } from "@printio/shared/library/sie";
import { SIE_CREDIT, SIE_SNAPSHOT_DATE, type SieEntry } from "@printio/shared/library/sie-weekly";
import type { ToggleFile } from "./LikkuteiTab";
import { CARD_CLASS, Credit, FileButton, JumpSelect, NoMatch, SearchBox } from "./parts";

/** Sichos In English: the weekly translations, by chelek and sefer. */
export function SieTab({
  allSie,
  added,
  canRefresh,
  checking,
  message,
  onCheck,
  query,
  onQuery,
  chosen,
  onToggle,
}: {
  allSie: SieEntry[];
  /** Weeks added after the saved copy. */
  added: number;
  canRefresh: boolean;
  checking: boolean;
  message: { ok: boolean; text: string } | null;
  onCheck: () => void;
  query: string;
  onQuery: (q: string) => void;
  chosen: (url: string) => boolean;
  onToggle: ToggleFile;
}) {
  const groups = groupSie(allSie, query);
  const places = groups.flatMap((g, i) => g.sefarim.map((sf, j) => ({ id: `sefer-${i}-${j}`, label: `Chelek ${g.chelek}: ${sf.sefer}` })));

  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-[18rem_minmax(0,1fr)]">
        <JumpSelect label="Jump to a sefer" options={places} />
        <SearchBox value={query} onChange={onQuery} />
      </div>
      {groups.length === 0 && <NoMatch onClear={() => onQuery("")} />}
      {groups.map((g, i) => (
        <div key={g.chelek} className="space-y-3">
          <h2 className="pt-2 text-lg font-semibold">Chelek {g.chelek}</h2>
          {g.sefarim.map((sf, j) => (
            <section key={sf.sefer} id={`sefer-${i}-${j}`} className="scroll-mt-20">
              <h3 className="mb-1.5 text-[13px] font-medium text-[var(--color-muted)]">Sefer {sf.sefer}</h3>
              <ul className={`${CARD_CLASS} divide-y divide-[var(--color-border)]`}>
                {sf.entries.map((e) => (
                  <li key={e.url} className="flex items-center justify-between gap-3 py-2 pe-3 ps-4">
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">{e.title}</span>
                      {e.volume !== undefined && (
                        <span className="block text-[13px] text-[var(--color-muted)]">
                          Vol. {e.volume}, p. {e.page}
                        </span>
                      )}
                    </span>
                    <FileButton label="English" ariaLabel={`English: ${e.title}`} chosen={chosen(e.url)} onToggle={() => onToggle(`${e.title} (SIE, Chelek ${e.chelek})`, e.url, SIE_CREDIT, sieContentRange(e))} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      ))}
      <div className="space-y-2 pt-2">
        <Credit>
          The weekly English translations of the Rebbe&apos;s Likkutei Sichos, courtesy of Sichos In English (sie.org). Cover and dedication pages are skipped. {allSie.length} weeks, copied on {SIE_SNAPSHOT_DATE}
          {added > 0 ? ` and ${added} newer ${added === 1 ? "week" : "weeks"} added since` : ""}.
        </Credit>
        {canRefresh && (
          <div className="flex flex-col items-center gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={onCheck} pending={checking} pendingLabel="Checking Sichos In English...">
              Check for new weeks
            </Button>
            {message && (message.ok ? <p role="status" className="text-center text-sm">{message.text}</p> : <FormError message={message.text} />)}
          </div>
        )}
      </div>
    </div>
  );
}
