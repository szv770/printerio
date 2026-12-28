"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, FormError } from "@/components/ui";
import { libraryEntryAction, libraryLikkutAction, libraryListAction, refreshSieAction } from "@/app/(dashboard)/print/library/actions";
import { importLinkAction } from "@/app/(dashboard)/print/import-link-action";
import { putBuiltBooklet } from "@/lib/booklet/handoff";
import { singleFilePrintUrl } from "@/lib/booklet/builder-params";
import { SIE_WEEKLY, type SieEntry } from "@printio/shared/library/sie-weekly";
import { mergeSie } from "@printio/shared/library/sie-store";
import { addToCart, CART_MAX, clearCart, MAFTEIACH_CREDIT, readCart, removeFromCart, type CartItem } from "@/lib/library/cart";
import type { EntrySection, LikkutPage, ListEntry, ListPage } from "@printio/shared/library/mafteiach-parse";
import { isLibraryWaiting } from "@/lib/library/results";
import { createWaitController } from "@/lib/library/wait-controller";
import { SOMETHING_WENT_WRONG, watchLibraryWait, type ShowWait, type WaitView } from "@/lib/library/wait-flow";
import { ChosenBar } from "./ChosenBar";
import { DailyStudyPanel } from "./DailyStudyPanel";
import { partFromSearch, type Part } from "./library-parts";
import { LibraryTabs } from "./LibraryTabs";
import { LikkuteiTab } from "./LikkuteiTab";
import { ListTab } from "./ListTab";
import { SieTab } from "./SieTab";
import { WaitNotice } from "./WaitNotice";

/** The part to open on: the address's ?part= (also right after Back, when the server's answer may be an older one). */
function firstPart(fromServer: Part): Part {
  if (typeof window === "undefined" || window.location.pathname !== "/print/library") return fromServer;
  return partFromSearch(new URLSearchParams(window.location.search).get("part")) ?? fromServer;
}

/** Browse the Mafteiach library (Likkutei Sichos, maamarim, sichos and farbrengens) and pick files for a booklet. Admins and early-tools people only. */
export function LibraryBrowser({ extraSie = [], canRefreshSie = false, initialPart = "daily" }: { extraSie?: SieEntry[]; canRefreshSie?: boolean; initialPart?: Part }) {
  const router = useRouter();
  const [tab, setTab] = useState<Part>(() => firstPart(initialPart));
  // What was last asked for, so the volume and year switches show it while it is on its way.
  const [wantVolume, setWantVolume] = useState(1);
  const [wantYear, setWantYear] = useState<string | undefined>();
  const [cart, setCart] = useState<CartItem[]>([]);
  const [notice, setNotice] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [printError, setPrintError] = useState<string | undefined>();
  // Only when the website is set to fetch library pages through a print server: the page is not there yet (or the print server is off).
  // While it is not there the screen asks again by itself (lib/library/wait-poller.ts); `waitCtl` holds at most one such wait per item.
  const [waiting, setWaiting] = useState<WaitView | null>(null);
  const [entryWaiting, setEntryWaiting] = useState<Record<string, WaitView | undefined>>({});
  const [waitCtl] = useState(() => createWaitController());
  const retryMain = useRef<() => void>(() => {});
  const mainLoad = useRef(0);
  const openRef = useRef<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [printing, startPrint] = useTransition();
  const [checking, startCheck] = useTransition();
  const [sieMessage, setSieMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const allSie = mergeSie(SIE_WEEKLY, extraSie);
  const [query, setQuery] = useState("");

  const [likkut, setLikkut] = useState<LikkutPage | null>(null);
  const [lists, setLists] = useState<Partial<Record<"maamorim" | "all", ListPage>>>({});
  const [open, setOpen] = useState<string | null>(null);
  const [entries, setEntries] = useState<Record<string, EntrySection[] | "loading" | string>>({});

  // The person left (another page, another tab of this app) or the screen closed: no wait is left running.
  useEffect(() => () => waitCtl.stopAll(), [waitCtl]);
  useEffect(() => {
    openRef.current = open;
  }, [open]);

  // The cart lives in sessionStorage, which the server render cannot see: read it after mount.
  useEffect(() => {
    const t = setTimeout(() => setCart(readCart()), 0);
    return () => clearTimeout(t);
  }, []);

  const chosen = (url: string) => cart.some((i) => i.url === url);
  function toggle(title: string, url: string, credit = MAFTEIACH_CREDIT, pages?: string) {
    setNotice(undefined);
    setPrintError(undefined);
    if (chosen(url)) return setCart(removeFromCart(url));
    const res = addToCart({ title, url, credit, ...(pages ? { pages } : {}) });
    setCart(res.items);
    if (res.full) setNotice(`A booklet holds up to ${CART_MAX} files. Remove one to add another.`);
  }

  /** The simple path: one file, straight to the Print screen. No booklet wizard unless the person asks for it. */
  function printOne() {
    const item = cart[0];
    if (!item) return;
    setPrintError(undefined);
    startPrint(async () => {
      try {
        const data = new FormData();
        data.set("link", item.url);
        const result = await importLinkAction(data);
        if (result.error || !result.imported) return setPrintError(result.error ?? "Something went wrong. Try again.");
        const res = await fetch(result.imported.signedUrl, { cache: "no-store" });
        if (!res.ok) throw new Error("download");
        putBuiltBooklet(new File([await res.blob()], result.imported.fileName, { type: "application/pdf", lastModified: Date.now() }));
        clearCart();
        router.push(singleFilePrintUrl(item.pages));
      } catch {
        setPrintError("Printio could not get that file. Try again.");
      }
    });
  }

  function checkForNewWeeks() {
    setSieMessage(null);
    startCheck(async () => {
      try {
        const res = await refreshSieAction();
        setSieMessage({ ok: res.ok, text: res.message });
        if (res.ok) router.refresh();
      } catch {
        setSieMessage({ ok: false, text: "Something went wrong on our side. Try again." });
      }
    });
  }

  /** Stops every wait and clears what they showed (used when the person switches tab or loads another list). */
  function clearAllWaits() {
    mainLoad.current += 1;
    waitCtl.stopAll();
    setWaiting(null);
    const stuck = Object.keys(entryWaiting);
    if (stuck.length === 0) return;
    setEntryWaiting({});
    setEntries((cur) => {
      const next = { ...cur };
      for (const k of stuck) delete next[k];
      return next;
    });
  }

  /** One opened entry is closed, or another one is opened: its wait (if any) ends and it will be asked afresh when opened again. */
  function forgetEntryWait(path: string) {
    waitCtl.stop(`entry:${path}`);
    if (!entryWaiting[path]) return;
    setEntryWaiting((cur) => ({ ...cur, [path]: undefined }));
    setEntries((cur) => {
      const next = { ...cur };
      delete next[path];
      return next;
    });
  }

  function loadVolume(n: number) {
    setWantVolume(n);
    retryMain.current = () => loadVolume(n);
    // The volume decides which English sichos belong to each row, so a page that does not say which it is gets the one asked for.
    const apply = (page: LikkutPage) => setLikkut({ ...page, current: page.current ?? n });
    setError(undefined);
    waitCtl.stop("main");
    setWaiting(null);
    const mine = ++mainLoad.current;
    startTransition(async () => {
      const res = await libraryLikkutAction(n).catch(() => null);
      if (!res) return setError("Something went wrong on our side. Try again.");
      if (!res.ok) {
        if (!isLibraryWaiting(res)) return setError(res.message);
        return watchLibraryWait<{ ok: true; page: LikkutPage }>({ controller: waitCtl, key: "main", first: res, isShown: () => mainLoad.current === mine, ask: () => libraryLikkutAction(n), show: setWaiting, onOk: (r) => apply(r.page), onFail: setError });
      }
      apply(res.page);
    });
  }

  function loadYear(section: "maamorim" | "all", year?: string) {
    setWantYear(year);
    retryMain.current = () => loadYear(section, year);
    setError(undefined);
    clearAllWaits();
    const mine = mainLoad.current;
    const apply = (page: ListPage) => {
      setLists((cur) => ({ ...cur, [section]: page }));
      setOpen(null);
    };
    startTransition(async () => {
      const res = await libraryListAction(section, year).catch(() => null);
      if (!res) return setError("Something went wrong on our side. Try again.");
      if (!res.ok) {
        if (!isLibraryWaiting(res)) return setError(res.message);
        return watchLibraryWait<{ ok: true; page: ListPage }>({ controller: waitCtl, key: "main", first: res, isShown: () => mainLoad.current === mine, ask: () => libraryListAction(section, year), show: setWaiting, onOk: (r) => apply(r.page), onFail: setError });
      }
      apply(res.page);
    });
  }

  function openEntry(entry: ListEntry) {
    const key = entry.path;
    if (open === key) {
      forgetEntryWait(key);
      return setOpen(null);
    }
    if (open) forgetEntryWait(open);
    setOpen(key);
    if (entries[key] && entries[key] !== "loading" && typeof entries[key] !== "string") return;
    fetchEntry(entry);
  }

  function fetchEntry(entry: ListEntry) {
    const key = entry.path;
    waitCtl.stop(`entry:${key}`);
    setEntryWaiting((cur) => ({ ...cur, [key]: undefined }));
    setEntries((cur) => ({ ...cur, [key]: "loading" }));
    const showEntry: ShowWait = (next) =>
      setEntryWaiting((cur) => {
        const v = typeof next === "function" ? next(cur[key] ?? null) : next;
        return { ...cur, [key]: v ?? undefined };
      });
    const settle = (sections: EntrySection[] | string) => setEntries((cur) => ({ ...cur, [key]: sections }));
    void libraryEntryAction(entry.path)
      .then((res) => {
        if (res.ok) return settle(res.sections);
        if (!isLibraryWaiting(res)) return settle(res.message);
        settle(res.message);
        watchLibraryWait<{ ok: true; sections: EntrySection[] }>({ controller: waitCtl, key: `entry:${key}`, first: res, isShown: () => openRef.current === key, ask: () => libraryEntryAction(entry.path), show: showEntry, onOk: (r) => settle(r.sections), onFail: settle });
      })
      .catch(() => settle(SOMETHING_WENT_WRONG));
  }

  function loadFor(part: Part) {
    if (part === "likkutei" && !likkut) loadVolume(1);
    if (part === "maamorim" || part === "all") if (!lists[part]) loadYear(part);
  }

  function chooseTab(next: Part) {
    if (next === tab) return;
    setTab(next);
    // Kept in the address, so Back from the booklet builder comes back to the same part.
    window.history.replaceState(null, "", `?part=${next}`);
    clearAllWaits();
    setError(undefined);
    setNotice(undefined);
    setPrintError(undefined);
    setQuery("");
    loadFor(next);
  }

  // The part opened on is loaded once, after mount; the others load when they are first opened.
  useEffect(() => {
    const t = setTimeout(() => loadFor(tab), 0);
    return () => clearTimeout(t);
    // Deliberately once, after mount; loadFor is recreated on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const list = tab === "maamorim" || tab === "all" ? lists[tab] : undefined;
  const currentYear = list?.years.find((y) => y.current)?.year ?? "";
  // Placeholder rows: nothing to show yet, or another volume or year is on its way.
  const idle = !error && !waiting;
  const likkutLoading = likkut ? pending && wantVolume !== likkut.current : idle;
  const listLoading = list ? pending && !!wantYear && wantYear !== currentYear : idle;

  return (
    <div>
      <LibraryTabs value={tab} onChange={chooseTab} panelId="library-panel" />

      <div id="library-panel" role="tabpanel" aria-labelledby={`library-tab-${tab}`} className="mt-4 space-y-3">
        {error && (
          <div className="space-y-2">
            <FormError message={error} />
            {tab !== "daily" && tab !== "sie" && (
              <Button type="button" variant="secondary" size="sm" onClick={() => retryMain.current()}>
                Try again
              </Button>
            )}
          </div>
        )}
        {waiting && <WaitNotice view={waiting} onTryAgain={() => retryMain.current()} />}

        {tab === "daily" && <DailyStudyPanel />}

        {tab === "likkutei" && (
          <LikkuteiTab
            page={likkut}
            loading={likkutLoading}
            volume={pending || waiting ? wantVolume : (likkut?.current ?? null)}
            onVolume={loadVolume}
            allSie={allSie}
            query={query}
            onQuery={setQuery}
            chosen={chosen}
            onToggle={toggle}
          />
        )}

        {(tab === "maamorim" || tab === "all") && (
          <ListTab
            key={tab}
            page={list}
            loading={listLoading}
            year={(pending || waiting) && wantYear ? wantYear : currentYear}
            onYear={(y) => loadYear(tab, y)}
            open={open}
            entries={entries}
            entryWaiting={entryWaiting}
            onOpen={openEntry}
            onRetryEntry={fetchEntry}
            query={query}
            onQuery={setQuery}
            chosen={chosen}
            onToggle={toggle}
          />
        )}

        {tab === "sie" && (
          <SieTab
            allSie={allSie}
            added={extraSie.length}
            canRefresh={canRefreshSie}
            checking={checking}
            message={sieMessage}
            onCheck={checkForNewWeeks}
            query={query}
            onQuery={setQuery}
            chosen={chosen}
            onToggle={toggle}
          />
        )}
      </div>

      {tab !== "daily" && cart.length > 0 && (
        <ChosenBar
          cart={cart}
          printing={printing}
          notice={notice}
          error={printError}
          onPrint={printOne}
          onBooklet={() => router.push("/print/booklet")}
          onRemove={(url) => {
            setNotice(undefined);
            setCart(removeFromCart(url));
          }}
          onClear={() => {
            clearCart();
            setCart([]);
          }}
        />
      )}
    </div>
  );
}
