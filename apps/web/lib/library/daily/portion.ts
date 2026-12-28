import type { OfferedStudy } from "./studies";

/**
 * The source's portion line as a person would say it. Pure and safe in the browser. Only the line that names the portion is
 * tidied, never the text of the study. A shape it does not know comes back as it was (without the "| Shiur 328" at the end).
 *   chumash  "Parshat Shemot, 1st Portion (Shemot (Exodus) 1:1-1:17)"            -> "Parshat Shemot, 1st portion (1:1-17)"
 *   rambam   "Edut - Chapter 20, Edut - Chapter 21, Edut - Chapter 22 | Shiur 1" -> "Edut, chapters 20-22"
 *   hayomyom "Hayom Yom"                                                         -> "" (it only repeats the study's name)
 */
export function tidyPortion(study: OfferedStudy | string, portion: string): string {
  const line = portion.replace(/\s*\|\s*Shiur\s+\d+\s*$/i, "").replace(/\s+/g, " ").trim();
  if (study === "hayomyom") return /^hayom yom$/i.test(line) ? "" : line;
  if (study === "chumash") {
    const named = line.replace(/\bPortion\b/, "portion");
    const m = /^(.*?)\s*\((?:.*\s)?(\d+):(\d+)\s*[-–]\s*(\d+):(\d+)\)$/.exec(named);
    if (!m) return named;
    const [, name, c1, v1, c2, v2] = m;
    return `${name} (${c1}:${v1}-${c1 === c2 ? v2 : `${c2}:${v2}`})`;
  }
  if (study === "rambam3" || study === "rambam1") return tidyChapters(line);
  return line;
}

function tidyChapters(line: string): string {
  const groups: { name: string; chapters: number[] }[] = [];
  for (const part of line.split(/,\s+(?=[^,]* - Chapter \d+)/)) {
    const m = /^(.+) - Chapter (\d+)$/.exec(part.trim());
    if (!m) return line;
    const last = groups[groups.length - 1];
    if (last && last.name === m[1]) last.chapters.push(Number(m[2]));
    else groups.push({ name: m[1]!, chapters: [Number(m[2])] });
  }
  return groups
    .map(({ name, chapters }) => {
      const run = chapters.every((c, i) => i === 0 || c === chapters[i - 1]! + 1);
      if (chapters.length === 1) return `${name}, chapter ${chapters[0]}`;
      return `${name}, chapters ${run ? `${chapters[0]}-${chapters[chapters.length - 1]}` : chapters.join(", ")}`;
    })
    .join("; ");
}
