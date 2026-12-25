import { describe, expect, it } from "vitest";
import { padRect, placeCard, type Rect, type Size } from "./tour-position";

function check(target: Rect, view: Size, card: Size) {
  const p = placeCard(target, view, card);
  const height = Math.min(card.height, p.maxHeight ?? card.height);
  const what = JSON.stringify({ target, view, p });
  expect(p.top, what).toBeGreaterThanOrEqual(0);
  expect(p.left, what).toBeGreaterThanOrEqual(0);
  expect(p.top + height, what).toBeLessThanOrEqual(view.height);
  expect(p.left + card.width, what).toBeLessThanOrEqual(view.width);
  const apart = p.top >= target.top + target.height || p.top + height <= target.top || p.left >= target.left + target.width || p.left + card.width <= target.left;
  expect(apart, what).toBe(true);
  return p;
}

describe("placeCard", () => {
  it("goes below, or above when below is full", () => {
    expect(check({ top: 80, left: 20, width: 300, height: 100 }, { width: 360, height: 640 }, { width: 320, height: 180 }).side).toBe("bottom");
    expect(check({ top: 580, left: 100, width: 60, height: 56 }, { width: 360, height: 640 }, { width: 320, height: 180 }).side).toBe("top");
  });

  it("goes beside on a phone turned sideways", () => {
    expect(check({ top: 100, left: 20, width: 200, height: 200 }, { width: 844, height: 390 }, { width: 320, height: 200 }).side).toBe("right");
  });

  it("never covers the target or leaves the screen, wherever the target is", () => {
    for (const view of [{ width: 360, height: 640 }, { width: 390, height: 844 }, { width: 844, height: 390 }, { width: 1280, height: 800 }]) {
      const card = { width: Math.min(320, view.width - 16), height: 190 };
      for (let top = 0; top <= view.height - 48; top += 37) {
        for (let left = 0; left <= view.width - 44; left += 53) {
          check({ top, left, width: Math.min(200, view.width - left), height: 48 }, view, card);
        }
      }
    }
  });

  it("keeps the highlight on screen", () => {
    expect(padRect({ top: 2, left: 300, width: 58, height: 44 }, 6, { width: 360, height: 640 })).toEqual({ top: 0, left: 294, width: 66, height: 52 });
  });
});
