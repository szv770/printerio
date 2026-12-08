import { describe, expect, it } from "vitest";
import { layoutPicture, PICTURE_MARGIN_PT, renderSize } from "./image-layout";

const M = PICTURE_MARGIN_PT;

describe("layoutPicture", () => {
  it("fit: a tall photo on a portrait page, whole, centered, as large as fits inside the margins", () => {
    const l = layoutPicture(3024, 4032, { fit: "fit", margins: true });
    expect(l.page).toEqual({ width: 612, height: 792 });
    // 3:4 photo: limited by width (540 wide area -> 720 tall, area is 720 tall): exactly fills both.
    expect(l.dest.width).toBeCloseTo(540);
    expect(l.dest.height).toBeCloseTo(720);
    expect(l.dest.x).toBeCloseTo(M);
    expect(l.dest.y).toBeCloseTo(M);
    expect(l.crop).toEqual({ sx: 0, sy: 0, sw: 3024, sh: 4032 });
  });

  it("orientation: a wide picture turns the page landscape", () => {
    const l = layoutPicture(4000, 2000, { fit: "fit", margins: true });
    expect(l.page).toEqual({ width: 792, height: 612 });
    expect(l.dest.width).toBeCloseTo(720);
    expect(l.dest.height).toBeCloseTo(360);
    expect(l.dest.y).toBeCloseTo((612 - 360) / 2);
  });

  it("a square picture stays portrait", () => {
    expect(layoutPicture(1000, 1000, { fit: "fit", margins: false }).page).toEqual({ width: 612, height: 792 });
  });

  it("fit without margins runs to the paper edge on the limiting side", () => {
    const l = layoutPicture(1000, 1000, { fit: "fit", margins: false });
    expect(l.dest).toEqual({ x: 0, y: (792 - 612) / 2, width: 612, height: 612 });
  });

  it("fill: covers the whole printable area and trims the edges evenly", () => {
    const l = layoutPicture(1000, 1000, { fit: "fill", margins: true });
    expect(l.dest).toEqual({ x: M, y: M, width: 540, height: 720 });
    // Area is 540x720 (3:4): from a square, the full height is kept and the sides are trimmed.
    expect(l.crop.sh).toBeCloseTo(1000);
    expect(l.crop.sw).toBeCloseTo(750);
    expect(l.crop.sx).toBeCloseTo(125);
    expect(l.crop.sy).toBeCloseTo(0);
  });

  it("fill without margins covers the whole page", () => {
    const l = layoutPicture(2000, 1000, { fit: "fill", margins: false });
    expect(l.dest).toEqual({ x: 0, y: 0, width: 792, height: 612 });
    // The page (792:612) is less wide than the 2:1 picture, so the sides are trimmed.
    expect(l.crop.sh).toBeCloseTo(1000);
    expect(l.crop.sw).toBeCloseTo((792 / 612) * 1000);
  });

  it("actual size: a small picture prints at 96 pixels per inch, centered", () => {
    const l = layoutPicture(480, 240, { fit: "actual", margins: true });
    expect(l.dest.width).toBeCloseTo(360); // 5 inches
    expect(l.dest.height).toBeCloseTo(180);
    expect(l.dest.x).toBeCloseTo((792 - 360) / 2);
    expect(l.shrunk).toBe(false);
  });

  it("actual size: a picture bigger than the page is shrunk to fit, never cut", () => {
    const l = layoutPicture(4032, 3024, { fit: "actual", margins: true });
    expect(l.shrunk).toBe(true);
    expect(l.dest.width).toBeCloseTo(720);
    expect(l.crop).toEqual({ sx: 0, sy: 0, sw: 4032, sh: 3024 });
  });
});

describe("renderSize", () => {
  it("never upscales a small picture", () => {
    expect(renderSize(layoutPicture(300, 200, { fit: "fit", margins: true }))).toEqual({ width: 300, height: 200 });
  });
  it("caps a phone photo at 300 pixels per inch on paper", () => {
    const s = renderSize(layoutPicture(3024, 4032, { fit: "fit", margins: true }));
    expect(s.width).toBe(2250); // 7.5 in * 300
    expect(s.height).toBe(3000); // 10 in * 300
  });
});
