/**
 * Where the guided tour's card goes (components/help/TourHost.tsx). Pure numbers, no DOM, so it is unit tested.
 * The one promise: the card is always fully on screen and never covers the thing it points at.
 */

export interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface CardPlace {
  side: "bottom" | "top" | "right" | "left";
  top: number;
  left: number;
  /** Set only when the card must scroll inside itself to stay off the target. */
  maxHeight?: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));

/** `target` is the highlighted box (already padded); `view` is the visible screen (smaller while a phone keyboard is up). */
export function placeCard(target: Rect, view: Size, card: Size, gap = 12, margin = 8): CardPlace {
  const bottom = target.top + target.height;
  const right = target.left + target.width;
  const space = {
    bottom: view.height - bottom - gap - margin,
    top: target.top - gap - margin,
    right: view.width - right - gap - margin,
    left: target.left - gap - margin,
  };
  const centeredLeft = clamp(target.left + target.width / 2 - card.width / 2, margin, view.width - card.width - margin);
  const centeredTop = clamp(target.top + target.height / 2 - card.height / 2, margin, view.height - card.height - margin);

  if (space.bottom >= card.height) return { side: "bottom", top: Math.max(margin, bottom + gap), left: centeredLeft };
  if (space.top >= card.height) return { side: "top", top: Math.min(target.top - gap, view.height - margin) - card.height, left: centeredLeft };
  if (space.right >= card.width && card.height <= view.height - 2 * margin) return { side: "right", top: centeredTop, left: right + gap };
  if (space.left >= card.width && card.height <= view.height - 2 * margin) return { side: "left", top: centeredTop, left: target.left - gap - card.width };

  // Nothing fits whole: take the roomier of above and below and let the card scroll.
  if (space.bottom >= space.top) return { side: "bottom", top: bottom + gap, left: centeredLeft, maxHeight: Math.max(0, space.bottom) };
  return { side: "top", top: margin, left: centeredLeft, maxHeight: Math.max(0, space.top) };
}

/** Inflates a rect, keeping it on screen, to give the highlight some breathing room. */
export function padRect(rect: Rect, padding: number, view: Size): Rect {
  const top = Math.max(0, rect.top - padding);
  const left = Math.max(0, rect.left - padding);
  return {
    top,
    left,
    width: Math.min(view.width, rect.left + rect.width + padding) - left,
    height: Math.min(view.height, rect.top + rect.height + padding) - top,
  };
}
