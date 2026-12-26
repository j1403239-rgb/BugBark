import { describe, expect, it } from "vitest";
import { fitImage, toPoint, toRatio } from "../src/core/position";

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
