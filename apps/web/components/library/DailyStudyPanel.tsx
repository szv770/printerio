"use client";

import { withReason } from "@/lib/ui/error-reason";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Printer } from "lucide-react";
import { Button, Checkbox, Collapsible, FormError, Segmented, Skeleton } from "@/components/ui";
import { buildDailyBookletAction, dailyDayAction, dailyFontsAction, type DailyDayItem } from "@/app/(dashboard)/print/library/daily-actions";
import { putBuiltBooklet } from "@/lib/booklet/handoff";
import { builderPrintUrl } from "@/lib/booklet/builder-params";
import { localIsoDate, shiftIso } from "@printio/shared/library/daily/dates";
import { tidyPortion } from "@/lib/library/daily/portion";
import { DAILY_CREDIT, type OfferedStudy } from "@/lib/library/daily/studies";
import type { ColumnSplit, Language } from "@/lib/library/daily/fill";
import type { Arrange } from "@/lib/library/daily/merge";
import { FONT_ROLES, type FontFacts, type FontRole } from "@/lib/booklet/font-families";
import {
  effective,
  englishFamilyChoices,
  englishRolePlan,
  familyOfFont,
  hebrewFamilyChoices,
  hebrewRolePlan,
  preferredHebrewFont,
  resolveFontIds,
  validOverrides,
  withFacts,
  type RoleOverrides,
  type RolePlan,
} from "@/lib/booklet/font-roles";
import { FontSelect, RoleSelects } from "./DailyFonts";
import { DayPicker, DaysRow } from "./DayPicker";
import { CARD_CLASS, Credit } from "./parts";

function pdfFile(base64: string, name: string): File {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new File([bytes], name, { type: "application/pdf", lastModified: Date.now() });
}

export interface DailyApi {
  day: typeof dailyDayAction;
  build: typeof buildDailyBookletAction;
  fonts: typeof dailyFontsAction;
}

// Remembered on this device. The first key is older than font families and held one font's id; it is still read.
const LATIN_FONT_KEY = "printio.daily.latinFont";
// New names on 2026-12-28, when booklets began to start in SBL Hebrew: Hebrew choices made before that are not read.
const HEBREW_FAMILY_KEY = "printio.daily.hebrewFamily2";
const LATIN_FAMILY_KEY = "printio.daily.latinFamily";
const ROLES_KEY = "printio.daily.fontRoles2";
const COLUMNS_KEY = "printio.daily.columns";
const COVER_KEY = "printio.daily.cover";
const LANGUAGE_KEY = "printio.daily.language";
const SHEET_KEY = "printio.daily.sheet";
// The studies left unticked (not the ticked ones), so a study that was not offered that day stays as it was.
const OFF_KEY = "printio.daily.studiesOff";
const readOff = (): string[] => {
  try {
    const v: unknown = JSON.parse(readSaved(OFF_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};
const readSaved = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const saveChoice = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* a remembered choice is only a convenience */
  }
};

type FontOption = { id: string; name: string; hasVowels: boolean; hasCantillation: boolean; hasHebrew: boolean; hasLatin: boolean };
type Overrides = { he: RoleOverrides; en: RoleOverrides };

const LANGUAGE_NAMES: Record<Language, string> = { both: "Hebrew + English", he: "Hebrew", en: "English" };
const COLUMN_NAMES: Record<ColumnSplit, string> = { auto: "automatic columns", even: "even columns", wider: "wider English", much: "much wider English" };

/**
 * The library's Daily study tab: the day's Chumash with Rashi, Tanya, Hayom Yom and Rambam, in a booklet whose pages are filled
 * edge to edge (Hebrew on the left, English on the right, or either alone), with a front page that lists what is inside. One
 * booklet can hold up to a week, arranged by day or by study. Printio fetches a day from its source the first time anyone opens
 * it and keeps it, so nobody has to find or upload anything.
 */
export function DailyStudyPanel({ api }: { /** Stand-ins for the server actions, used only by the dev preview page. */ api?: Partial<DailyApi> }) {
  const router = useRouter();
  const call: DailyApi = { day: dailyDayAction, build: buildDailyBookletAction, fonts: dailyFontsAction, ...api };
  const [date, setDate] = useState<string | null>(null);
  const [today, setToday] = useState<string | null>(null);
  /** How many days after the first day the booklet goes on (0: one day). */
  const [extraDays, setExtraDays] = useState(0);
  const [arrange, setArrange] = useState<Arrange>("day");
  const [skipMissing, setSkipMissing] = useState(false);
  const [items, setItems] = useState<DailyDayItem[] | null>(null);
  const [loadError, setLoadError] = useState<string | undefined>();
  const [off, setOff] = useState<string[]>([]);
  const [language, setLanguage] = useState<Language>("both");
  const [sheet, setSheet] = useState<"letter" | "tabloid">("letter");
  const [columns, setColumns] = useState<ColumnSplit>("auto");
  const [cover, setCover] = useState(true);
  const [error, setError] = useState<string | undefined>();
  const [fonts, setFonts] = useState<FontOption[]>([]);
  const [facts, setFacts] = useState<Record<string, FontFacts>>({});
  const [englishFonts, setEnglishFonts] = useState<{ id: string; name: string }[]>([]);
  const [hebrewFamily, setHebrewFamily] = useState("");
  const [latinFamily, setLatinFamily] = useState("");
  const [overrides, setOverrides] = useState<Overrides>({ he: {}, en: {} });
  /** A built booklet held back (the chosen font lacks marks, or days were left out): the person decides whether to go on. */
  const [held, setHeld] = useState<{ file: File; direction: "ltr" | "rtl"; notes: string[]; font: boolean } | null>(null);
  const [building, startBuild] = useTransition();
  const latest = useRef(0);
  const dayCall = useRef(call.day);

  // "Today" is where the person is, which the server render cannot know: set it after mount.
  useEffect(() => {
    const t = setTimeout(() => {
      const now = localIsoDate();
      setToday(now);
      setDate(now);
      const lang = readSaved(LANGUAGE_KEY);
      if (lang === "both" || lang === "he" || lang === "en") setLanguage(lang);
      const paper = readSaved(SHEET_KEY);
      if (paper === "letter" || paper === "tabloid") setSheet(paper);
      setOff(readOff());
      const saved = readSaved(COLUMNS_KEY);
      if (saved === "auto" || saved === "even" || saved === "wider" || saved === "much") setColumns(saved);
      if (readSaved(COVER_KEY) === "off") setCover(false);
    }, 0);
    return () => clearTimeout(t);
  }, []);

  const faces = useMemo(() => withFacts(fonts, facts), [fonts, facts]);
  const bundled = useMemo(() => englishFonts.map((f) => ({ value: f.id, label: f.name })), [englishFonts]);
  const hebrewChoices = useMemo(() => hebrewFamilyChoices(faces), [faces]);
  const englishChoices = useMemo(() => englishFamilyChoices(bundled, faces), [bundled, faces]);
  const hebrewPlan = useMemo(() => hebrewRolePlan(faces, hebrewFamily), [faces, hebrewFamily]);
  const englishPlan = useMemo(() => englishRolePlan(bundled, faces, latinFamily), [bundled, faces, latinFamily]);

  // The uploaded fonts (Admin -> Fonts), grouped into families, and the bundled English fonts. The last choices are remembered on
  // this device, and dropped if a font is gone (or can no longer be used for that job).
  const fontsCall = useRef(call.fonts);
  useEffect(() => {
    let live = true;
    void fontsCall.current().then(
      (res) => {
        if (!live || !res.ok) return;
        const all = withFacts(res.fonts, res.faces);
        const english = res.englishFonts.map((f) => ({ value: f.id, label: f.name }));
        const sbl = preferredHebrewFont(all);
        const he = hebrewFamilyChoices(all).map((c) => c.value);
        const en = englishFamilyChoices(english, all).map((c) => c.value);
        const oldLatin = readSaved(LATIN_FONT_KEY);
        const heFamily = [readSaved(HEBREW_FAMILY_KEY), sbl ? familyOfFont(all, sbl.id) : null].find((v): v is string => v != null && he.includes(v)) ?? "";
        const enFamily = [readSaved(LATIN_FAMILY_KEY), oldLatin, oldLatin ? familyOfFont(all, oldLatin) : null].find((v): v is string => v != null && en.includes(v)) ?? en[0] ?? "";
        let saved: Partial<Overrides> = {};
        try {
          saved = JSON.parse(readSaved(ROLES_KEY) ?? "{}") as Partial<Overrides>;
        } catch {
          /* start from automatic */
        }
        setFonts(res.fonts);
        setFacts(res.faces ?? {});
        setEnglishFonts(res.englishFonts);
        setHebrewFamily(heFamily);
        setLatinFamily(enFamily);
        setOverrides({ he: validOverrides(hebrewRolePlan(all, heFamily), saved.he), en: validOverrides(englishRolePlan(english, all, enFamily), saved.en) });
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);

  const load = useCallback(async (day: string) => {
    const mine = ++latest.current;
    setItems(null);
    setLoadError(undefined);
    const res = await dayCall.current(day).catch(() => null);
    if (mine !== latest.current) return;
    if (!res) return setLoadError("Something went wrong on our side. Try again.");
    if (!res.ok) return setLoadError(res.message);
    setItems(res.items);
  }, []);

  useEffect(() => {
    if (!date) return;
    const t = setTimeout(() => void load(date), 0);
    return () => clearTimeout(t);
  }, [date, load]);

  const toDate = date ? shiftIso(date, extraDays) : null;
  const several = extraDays > 0;
  const picked: OfferedStudy[] = (items ?? []).map((i) => i.study).filter((s) => !off.includes(s));
  const togglePick = (s: OfferedStudy) => {
    const next = off.includes(s) ? off.filter((x) => x !== s) : [...off, s];
    setOff(next);
    setHeld(null);
    saveChoice(OFF_KEY, JSON.stringify(next));
  };
  const chooseDay = (day: string) => {
    setHeld(null);
    setDate(day);
  };

  const setOverride = (lang: "he" | "en", role: FontRole, value: string) => {
    setHeld(null);
    setOverrides((cur) => {
      const next = { ...cur, [lang]: { ...cur[lang], [role]: value || undefined } };
      saveChoice(ROLES_KEY, JSON.stringify(next));
      return next;
    });
  };
  const chooseFamily = (lang: "he" | "en", value: string) => {
    setHeld(null);
    if (lang === "he") setHebrewFamily(value);
    else setLatinFamily(value);
    saveChoice(lang === "he" ? HEBREW_FAMILY_KEY : LATIN_FAMILY_KEY, value);
    // A new family starts from Printio's own picks.
    setOverrides((cur) => {
      const next = { ...cur, [lang]: {} };
      saveChoice(ROLES_KEY, JSON.stringify(next));
      return next;
    });
  };

  function make() {
    if (!date || !toDate) return;
    setError(undefined);
    setHeld(null);
    startBuild(async () => {
      try {
        const res = await call.build({
          date,
          toDate,
          arrange,
          skipMissing: several && skipMissing,
          studies: picked,
          language,
          sheet,
          columns,
          cover,
          ...resolveFontIds({ language, hebrew: hebrewPlan, hebrewOverrides: overrides.he, english: englishPlan, englishOverrides: overrides.en }),
        });
        if (!res.ok) return setError(res.message);
        const file = pdfFile(res.pdfBase64, res.fileName);
        const notes = [...(res.skipped?.length ? [`Left out because it is not available: ${res.skipped.join("; ")}.`] : []), ...(res.fontWarning ? [res.fontWarning] : [])];
        if (notes.length > 0) return setHeld({ file, direction: res.direction, notes, font: !!res.fontWarning });
        putBuiltBooklet(file);
        router.push(builderPrintUrl(res.direction, sheet));
      } catch (e) {
        console.error("daily study build failed", e);
        setError(withReason("Something went wrong on our side. Try again.", e));
      }
    });
  }

  function goOn() {
    if (!held) return;
    putBuiltBooklet(held.file);
    router.push(builderPrintUrl(held.direction, sheet));
  }

  const picks = (plan: RolePlan, over: RoleOverrides) => {
    const [title, body, rashi] = FONT_ROLES.map((role) => effective(plan, over, role).label.replace(/ \(.*\)$/, ""));
    return title === body && body === rashi ? `${body} for everything` : `${title} titles, ${body} text, ${rashi} Rashi`;
  };
  const fontSummary = [language !== "en" ? `Hebrew: ${picks(hebrewPlan, overrides.he)}` : "", language !== "he" ? `English: ${picks(englishPlan, overrides.en)}` : ""].filter(Boolean).join(". ");

  const days = extraDays + 1;
  const holds = picked.length === 0 ? "Tick at least one study." : `${picked.length} ${picked.length === 1 ? "study" : "studies"}, ${days} ${days === 1 ? "day" : "days"}, ${LANGUAGE_NAMES[language]}`;
  const moreSummary = [cover ? "Front page" : "No front page", language === "both" ? COLUMN_NAMES[columns] : "", "fonts", several && skipMissing ? "skip missing days" : ""].filter(Boolean).join(", ");
  const ready = !!items && items.length > 0;

  return (
    <div className="flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,1fr)_21rem] lg:grid-rows-[auto_1fr_auto] lg:items-start">
      <div className="min-w-0 space-y-4 lg:col-start-1 lg:row-span-2 lg:row-start-1">
        <DayPicker date={date} today={today} several={several} onChange={chooseDay} />
        <DaysRow
          date={date}
          days={days}
          onChange={(n) => {
            setHeld(null);
            setExtraDays(n - 1);
          }}
        />

        {items === null && !loadError && (
          <div role="status" className={CARD_CLASS}>
            <span className="sr-only">Getting the day&apos;s study...</span>
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} aria-hidden="true" className="flex gap-3 border-t border-[var(--color-border)] p-4 first:border-t-0">
                <Skeleton className="h-5 w-5 shrink-0" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-4 w-2/5" />
                  <Skeleton className="h-3 w-3/5" />
                </div>
              </div>
            ))}
          </div>
        )}
        {loadError && (
          <div className="space-y-2">
            <FormError message={loadError} />
            <Button type="button" variant="secondary" size="sm" onClick={() => date && void load(date)}>
              Try again
            </Button>
          </div>
        )}

        {items && items.length === 0 && <p className="text-sm text-[var(--color-muted)]">Nothing is listed for this day.</p>}

        {ready && (
          <div>
            {several && <p className="mb-1.5 text-[13px] text-[var(--color-muted)]">What the first day holds:</p>}
            <ul aria-label="Studies" className={`${CARD_CLASS} divide-y divide-[var(--color-border)]`}>
              {items.map((i) => {
                const on = !off.includes(i.study);
                const portion = tidyPortion(i.study, i.portion);
                return (
                  <li key={i.study}>
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={on}
                      onClick={() => togglePick(i.study)}
                      className="flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-start hover:bg-[var(--color-surface-2)] focus-visible:outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--color-primary)]"
                    >
                      <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border ${on ? "border-[var(--color-primary)] bg-[var(--color-primary)] text-[var(--color-primary-fg)]" : "border-[var(--color-border-strong)]"}`} aria-hidden="true">
                        {on && <Check className="h-3.5 w-3.5" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className={`block text-[15px] font-semibold ${on ? "" : "text-[var(--color-muted)]"}`}>{i.label}</span>
                        {portion && portion !== i.label && <span className="block text-[13px] text-[var(--color-muted)] [overflow-wrap:anywhere]">{portion}</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>

      {ready && (
        <div className="min-w-0 space-y-4 lg:col-start-2 lg:row-start-1">
          <Segmented<Language>
            label="Language"
            value={language}
            onChange={(v) => {
              setHeld(null);
              setLanguage(v);
              saveChoice(LANGUAGE_KEY, v);
            }}
            options={[
              { value: "both", label: "Hebrew + English" },
              { value: "he", label: "Hebrew" },
              { value: "en", label: "English" },
            ]}
          />
          <Segmented<"letter" | "tabloid">
            label="Paper"
            value={sheet}
            onChange={(v) => {
              setHeld(null);
              setSheet(v);
              saveChoice(SHEET_KEY, v);
            }}
            options={[
              { value: "letter", label: "Regular Letter" },
              { value: "tabloid", label: "11x17" },
            ]}
          />
          {several && (
            <Segmented<Arrange>
              label="Arrange"
              value={arrange}
              onChange={setArrange}
              options={[
                { value: "day", label: "By day" },
                { value: "study", label: "By study" },
              ]}
              hint={arrange === "day" ? "Each day's studies together, one day after another." : "Every day's Chumash together, then every day's Tanya, and so on."}
            />
          )}
          <Collapsible id="daily-more" title="More options" summary={moreSummary} independent>
            <div className="space-y-4">
              <Checkbox
                label="Front page"
                description="A first page with the dates and what is inside. Off: the text starts on page 1 under a title."
                checked={cover}
                onChange={(e) => {
                  setCover(e.target.checked);
                  saveChoice(COVER_KEY, e.target.checked ? "on" : "off");
                }}
              />
              {several && (
                <Checkbox
                  label="Skip days that are not available"
                  description="Off: if a day cannot be had, Printio stops and says which. On: the booklet is made without it."
                  checked={skipMissing}
                  onChange={(e) => setSkipMissing(e.target.checked)}
                />
              )}
              {language === "both" && (
                <FontSelect
                  label="Column widths"
                  value={columns}
                  onChange={(v) => {
                    setColumns(v as ColumnSplit);
                    saveChoice(COLUMNS_KEY, v);
                  }}
                  hint="Automatic measures the text: English is usually longer, so it gets more room and the booklet needs fewer pages."
                >
                  <option value="auto">Automatic</option>
                  <option value="even">Even (50 / 50)</option>
                  <option value="wider">Wider English (40 / 60)</option>
                  <option value="much">Much wider English (33 / 67)</option>
                </FontSelect>
              )}
              {language !== "en" && (
                <FontSelect
                  label="Hebrew font"
                  value={hebrewFamily}
                  onChange={(v) => chooseFamily("he", v)}
                  hint={hebrewChoices.length <= 1 ? "An admin can add more Hebrew fonts under Admin, Fonts." : "Fonts marked \"no trop\" leave out the cantillation marks (the Chumash needs them)."}
                >
                  {hebrewChoices.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </FontSelect>
              )}
              {language !== "he" && (
                <FontSelect
                  label="English font"
                  value={latinFamily}
                  onChange={(v) => chooseFamily("en", v)}
                  hint={faces.some((f) => f.hasLatin) ? "Includes the English fonts your admins uploaded." : "An admin can upload your own English fonts under Admin, Fonts."}
                >
                  {englishChoices.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </FontSelect>
              )}
              <Collapsible id="daily-fonts" title="Fonts" summary={fontSummary} headingLevel={3} independent>
                <div className="space-y-4">
                  <p className="text-[13px] text-[var(--color-muted)]">
                    Printio uses a family&apos;s Bold for titles and headings and its Regular for the text and for Rashi. When a Hebrew family has no Bold, Printio makes its letters bold. Change any of them here.
                  </p>
                  {language !== "en" && <RoleSelects heading="Hebrew" plan={hebrewPlan} overrides={overrides.he} onChange={(role, v) => setOverride("he", role, v)} />}
                  {language !== "he" && <RoleSelects heading="English" plan={englishPlan} overrides={overrides.en} onChange={(role, v) => setOverride("en", role, v)} />}
                </div>
              </Collapsible>
              <p className="text-[13px] text-[var(--color-muted)]">The text fills every page edge to edge, using the fewest sheets that stay easy to read. {cover ? "The front page lists what is inside. " : ""}Hebrew-only booklets bind on the right.</p>
            </div>
          </Collapsible>
        </div>
      )}

      {ready && (
        <div className="sticky bottom-[var(--sticky-bottom,0.75rem)] z-30 max-h-[70vh] min-w-0 space-y-2 overflow-y-auto rounded-[1.25rem] border border-[var(--color-border-strong)] bg-[var(--color-surface)] p-3 shadow-[var(--shadow-pop)] lg:static lg:col-start-2 lg:row-start-2 lg:max-h-none lg:border-[var(--color-border)] lg:shadow-[var(--shadow-card)]">
          {error && <FormError message={error} />}
          {held && (
            <div role="alert" className="space-y-2 rounded-[var(--radius-control)] border border-[var(--color-border-strong)] p-3 text-sm">
              {held.notes.map((n) => (
                <p key={n} className="[overflow-wrap:anywhere]">
                  {n}
                </p>
              ))}
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" onClick={goOn}>
                  {held.font ? "Use it anyway" : "Continue"}
                </Button>
                <Button type="button" variant="secondary" size="sm" onClick={() => setHeld(null)}>
                  {held.font ? "Choose another font" : "Go back"}
                </Button>
              </div>
            </div>
          )}
          <p className="text-center text-[13px] text-[var(--color-muted)]" role="status">
            {holds}
          </p>
          <Button type="button" size="lg" className="w-full" onClick={make} pending={building} pendingLabel="Building the booklet..." disabled={picked.length === 0}>
            <Printer className="h-4 w-4" aria-hidden="true" />
            Make the booklet
          </Button>
        </div>
      )}

      <div className="lg:col-span-2 lg:row-start-3">
        <Credit>{DAILY_CREDIT}</Credit>
      </div>
    </div>
  );
}
