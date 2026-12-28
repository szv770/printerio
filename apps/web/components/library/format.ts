/** Pure text tidying for the library screens (display only: what goes into the booklet is unchanged). */

/** A sicha's label inside its parsha's card, without saying the parsha again ("נח - ח\"א ע' 4" gives "ח\"א ע' 4"). */
export function sichaRowLabel(label: string, parsha: string): string {
  let out = label.trim();
  if (parsha) {
    if (out.startsWith(`${parsha} - `)) out = out.slice(parsha.length + 3);
    out = out.replace(`(${parsha})`, "").trim();
  }
  return out || label;
}
