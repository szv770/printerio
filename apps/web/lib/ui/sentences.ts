/** Splitting short UI text into sentences, so each one can start on its own line (components/ui/Sentences.tsx).
 *  Not for real paragraphs. */

// The end of a sentence: . ! ? or an ellipsis (plus closing quotes), a space, then something that can start a sentence
// (a capital, a digit, Hebrew or Arabic, or "iPhone" / "macOS"). A URL or a host name has no space after its dots.
const BOUNDARY = /([.!?…]["'”’)\]]*)\s+(?=["'“‘([]?(?:[A-Z0-9\u0590-\u05FF\u0600-\u06FF]|i[A-Z]|macOS))/g;

// A dot that does not end a sentence: common abbreviations, a single initial, or a bare list number.
const ABBREVIATION = /(?:(?:^|[\s(])(?:e\.g|i\.e|etc|vs|Mr|Mrs|Ms|Dr|Prof|St|Mt|No|approx|a\.m|p\.m|[A-Z])|^\d+)\.$/;

export function splitSentences(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  for (const m of text.matchAll(BOUNDARY)) {
    const end = m.index + m[1]!.length;
    const sentence = text.slice(start, end).trim();
    if (ABBREVIATION.test(sentence)) continue;
    out.push(sentence);
    start = m.index + m[0].length;
  }
  const rest = text.slice(start).trim();
  if (rest) out.push(rest);
  return out;
}

/** Does the text read right to left (its first letter is Hebrew or Arabic)? */
export function isRtlText(text: string): boolean {
  const first = text.match(/\p{L}/u)?.[0];
  return !!first && /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/.test(first);
}
