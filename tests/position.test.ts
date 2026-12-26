import { describe, expect, it } from "vitest";
import { fitImage, similarity, toArea, toBox, toPoint, toRatio } from "../src/core/position";

const frame = { left: 100, top: 50, width: 200, height: 200 };
const wide = { width: 400, height: 200 };

describe("位置の割合", () => {
  it("割合にして戻すと同じ場所になる", () => {
    const ratio = toRatio(frame, { x: 160, y: 150 });
    expect(ratio).toEqual({ x: 0.3, y: 0.5 });
    expect(toPoint(frame, ratio)).toEqual({ x: 160, y: 150 });
  });

  it("枠の外は端に寄せる", () => {
    expect(toRatio(frame, { x: 0, y: 999 })).toEqual({ x: 0, y: 1 });
  });
});

describe("囲んだ範囲", () => {
  const drawn = { left: 90, top: 40, width: 220, height: 110 };

  it("割合にして戻すと同じ範囲になる。要素からはみ出した分も残る", () => {
    const area = toArea(frame, drawn);
    expect(area).toEqual({ x: -0.05, y: -0.05, width: 1.1, height: 0.55 });
    const restored = toBox(frame, area);
    for (const key of ["left", "top", "width", "height"] as const) expect(restored[key]).toBeCloseTo(drawn[key]);
  });

  it("同じ範囲なら1、重ならなければ0、大きすぎる枠は小さくなる", () => {
    expect(similarity(frame, frame)).toBe(1);
    expect(similarity(frame, { ...frame, left: 300 })).toBe(0);
    expect(similarity(frame, { left: 0, top: 0, width: 1000, height: 800 })).toBeLessThan(0.1);
  });
});

describe("画像そのものの範囲", () => {
  it("contain では余白を除く", () => {
    expect(fitImage(frame, wide, "contain", "50% 50%")).toEqual({ left: 100, top: 100, width: 200, height: 100 });
  });
  it("cover では切り取られた部分も含む", () => {
    expect(fitImage(frame, wide, "cover", "50% 50%")).toEqual({ left: 0, top: 50, width: 400, height: 200 });
    expect(fitImage(frame, wide, "cover", "0px 0px")).toEqual({ left: 100, top: 50, width: 400, height: 200 });
  });
  it("fill と、読み込み前の画像では枠をそのまま使う", () => {
    expect(fitImage(frame, wide, "fill", "50% 50%")).toEqual(frame);
    expect(fitImage(frame, { width: 0, height: 0 }, "contain", "50% 50%")).toEqual(frame);
  });
});
