import { describe, expect, it, vi } from "vitest";
import type { StudyBlock } from "@printio/shared/library/daily/page";
import { hebrewRolePlan, preferredHebrewFont, resolveFontIds, englishRolePlan, withFacts } from "@/lib/booklet/font-roles";
import { buildFilledPdf, type FillInput } from "./fill";
import { presentSections, withoutNoteNumbers } from "./merge";
import { tidyPortion } from "./portion";

vi.setConfig({ testTimeout: 60_000 });
vi.mock("server-only", () => ({}));

const RASHI: StudyBlock = { kind: "rashi", leadHe: "וַיִּֽשְׁרְצוּ.", he: "שֶׁהָיוּ יוֹלְדוֹת שִׁשָּׁה בְּכֶרֶס אֶחָד:", leadEn: "Prolific.", en: "- They gave birth to six children." };
const VERSE: StudyBlock = { kind: "verse", num: "כא", he: "וַיְהִ֕י", en: "And it was." };
const build = (language: FillInput["language"], blocks: StudyBlock[], heading = "") =>
  buildFilledPdf({ title: "Daily", items: [{ title: "Chumash", sections: [{ heading, blocks }] }], language, page: { width: 396, height: 612 }, margin: 28 });
const ops = async (language: FillInput["language"], blocks: StudyBlock[], heading = "") => (await build(language, blocks, heading)).plan.pages.flat();

describe("opening words are bold and the text runs on after them", () => {
  it("Rashi, in both languages: bold opening words, regular text, on one line", async () => {
    const all = await ops("both", [RASHI]);
    const he = all.find((o) => o.font === "boldHebrew" && o.role === "body")!;
    const heText = all.find((o) => o.font === "hebrew" && o.role === "body")!;
    expect(heText.y).toBe(he.y);
    expect(heText.x + heText.width).toBeLessThan(he.x);
    // Every letter, vowel and meteg is there: it is the font of the text, drawn thicker.
    expect(he.logical).toBe(RASHI.leadHe);
    expect(he.logical).toContain("\u05bd");
    const en = all.find((o) => o.logical === "Prolific.")!;
    expect(en).toMatchObject({ font: "bold", bold: true });
    const enText = all.find((o) => o.logical.startsWith("They gave"))!;
    expect(enText).toMatchObject({ font: "regular", bold: false, y: en.y });
    expect(enText.x).toBeGreaterThan(en.x + en.width);
  });

  it("an English comment titled only by its Hebrew words opens with them", async () => {
    const all = await ops("en", [{ ...RASHI, leadEn: undefined }]);
    expect(all.find((o) => o.font === "boldHebrew")!.logical).toBe("וַיִּשְׁרְצוּ");
    expect(all.some((o) => o.logical.startsWith("- They gave"))).toBe(true);
  });

  it("one language alone opens each verse with its number: letters in Hebrew, digits in English", async () => {
    expect((await ops("he", [VERSE])).some((o) => o.logical === "כא" && o.font === "boldHebrew")).toBe(true);
    expect((await ops("en", [VERSE])).some((o) => o.logical === "21" && o.font === "bold")).toBe(true);
    expect((await ops("both", [VERSE])).filter((o) => o.logical === "כא").map((o) => o.role)).toEqual(["number"]);
  });

  it("chapters have a Hebrew heading", async () => {
    const all = await ops("he", [VERSE], "Chapter 21");
    expect(all.filter((o) => o.role === "heading").map((o) => o.logical)).toContain("פרק כ״א");
  });

  it("a Hebrew booklet has no English line under a Hebrew title", async () => {
    const r = await buildFilledPdf({ title: "Daily", items: [{ title: "Rambam", titleHe: "רמב״ם", subtitle: "Edut, chapter 1", sections: [{ heading: "", blocks: [VERSE] }] }], language: "he", page: { width: 396, height: 612 }, margin: 28 });
    expect(r.plan.pages.flat().some((o) => o.logical.includes("Edut"))).toBe(false);
  });

  it("comments on one verse share one panel", async () => {
    const r = await build("both", [VERSE, RASHI, RASHI]);
    const [a, b] = r.plan.rects[0]!;
    expect(b!.y + b!.height).toBeCloseTo(a!.y, 3);
  });

  it("a study heading is never left alone at the foot of a page", async () => {
    const blocks: StudyBlock[] = [{ kind: "verse", he: "", en: "Some words of the study that run over several lines of the page. ".repeat(5) }];
    for (let n = 4; n < 16; n++) {
      const r = await buildFilledPdf({ title: "Daily", items: [{ title: "First", sections: [{ heading: "", blocks: Array.from({ length: n }, () => blocks[0]!) }] }, { title: "Second", sections: [{ heading: "", blocks }] }], language: "en", page: { width: 396, height: 612 }, margin: 28 });
      const page = r.plan.pages.find((p) => p.some((o) => o.logical === "Second"))!;
      const head = page.find((o) => o.logical === "Second")!;
      expect(page.some((o) => o.role === "body" && o.y < head.y)).toBe(true);
    }
  });
});

describe("the source's lines, marked but not reworded", () => {
  it("Hayom Yom: the date and the names of the lessons become opening words", () => {
    const v = (he: string, en: string): StudyBlock => ({ kind: "verse", he, en });
    const [s] = presentSections("hayomyom", [{ heading: "", blocks: [v("יום שישי (תש״ג) | יז טבת", "Friday Tevet 17 5703"), v("שיעורים:", "Torah lessons:"), v("חומש:ויחי, שישי.", "Chumash:Vay'chi, Shishi."), v("מה שנוהגים", "The reason")] }]);
    expect(s!.blocks[0]).toMatchObject({ leadHe: "יום שישי (תש״ג) | יז טבת", leadEn: "Friday Tevet 17 5703", he: "", en: "" });
    expect(s!.blocks[1]).toMatchObject({ leadHe: "שיעורים:", leadEn: "Torah lessons:", he: "", en: "" });
    expect(s!.blocks[2]).toMatchObject({ leadHe: "חומש:", he: "ויחי, שישי.", leadEn: "Chumash:", en: "Vay'chi, Shishi." });
    expect(s!.blocks[3]).toEqual(v("מה שנוהגים", "The reason"));
  });

  it("Tanya: only footnote numbers stuck to a word go", () => {
    expect(withoutNoteNumbers("designation of bnei aliyah:8")).toBe("designation of bnei aliyah:");
    expect(withoutNoteNumbers("be rectified’?13—Having")).toBe("be rectified’?—Having");
    expect(withoutNoteNumbers("(11Both interpretations")).toBe("(Both interpretations");
    for (const keep of ["Psalms 1:8 and 119", "the 248 positive mitzvot", "on the 26th", "ch. 10. Behold", "(12 months)", "(p. 43)"]) expect(withoutNoteNumbers(keep)).toBe(keep);
  });

  it("the portion line, as a person would say it", () => {
    expect(tidyPortion("chumash", "Parshat Shemot, 1st Portion (Shemot (Exodus) 1:1-1:17)")).toBe("Parshat Shemot, 1st portion (1:1-17)");
    expect(tidyPortion("chumash", "Parshat Shemot, 2nd Portion (Shemot (Exodus) 1:18-2:10)")).toBe("Parshat Shemot, 2nd portion (1:18-2:10)");
    expect(tidyPortion("rambam3", "Edut - Chapter 20, Edut - Chapter 21, Edut - Chapter 22 | Shiur 328")).toBe("Edut, chapters 20-22");
    expect(tidyPortion("rambam3", "Sanhedrin veha’Onashin - Chapter 25, Sanhedrin veha’Onashin - Chapter 26, Edut - Chapter 1 | Shiur 321")).toBe("Sanhedrin veha’Onashin, chapters 25-26; Edut, chapter 1");
    expect(tidyPortion("rambam1", "Something new | Shiur 3")).toBe("Something new");
    expect(tidyPortion("hayomyom", "Hayom Yom")).toBe("");
    expect(tidyPortion("tanya", "Likutei Amarim, end of Chapter 10")).toBe("Likutei Amarim, end of Chapter 10");
  });
});

describe("titles are bold unless the person says otherwise", () => {
  const ID = "00000000-0000-4000-8000-000000000001";
  const faces = withFacts([{ id: ID, name: "Siddur", hasHebrew: true, hasLatin: false, hasCantillation: true }], undefined);
  const english = englishRolePlan([], [], "");
  it("booklets start with SBL Hebrew when it was uploaded", () => {
    const sbl = { name: "SBL Hebrew", hasHebrew: true };
    expect(preferredHebrewFont([{ name: "OT Vilna", hasHebrew: true }, sbl])).toBe(sbl);
    expect(preferredHebrewFont([{ name: "SBL_Hbrw", hasHebrew: true }])).toBeDefined();
    expect(preferredHebrewFont([{ name: "OT Vilna", hasHebrew: true }])).toBeUndefined();
  });

  it("a family with no bold has its own letters made bold for titles, and can be told to use its own font", () => {
    const hebrew = hebrewRolePlan(faces, "fam:siddur");
    expect(hebrew.auto.body.value).toBe(ID);
    expect(hebrew.auto.title.label).toBe("Bold (Siddur)");
    expect(resolveFontIds({ language: "he", hebrew, english })).toMatchObject({ fontId: ID, titleFontId: null });
    expect(resolveFontIds({ language: "he", hebrew, hebrewOverrides: { title: ID }, english })).toMatchObject({ fontId: ID, titleFontId: ID });
  });
});
