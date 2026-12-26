import { describe, expect, it } from "vitest";
import { connect, placeBalloon, placeDetail, placeForm } from "../src/core/balloon";
import type { Box } from "../src/core/position";

const screen = { width: 1000, height: 700 };
const balloon = { width: 200, height: 60 };
const mark: Box = { left: 300, top: 300, width: 200, height: 50 };
const isApart = (a: Box, b: Box) =>
  a.left + a.width <= b.left || b.left + b.width <= a.left || a.top + a.height <= b.top || b.top + b.height <= a.top;
const isInside = ({ left, top, width, height }: Box) =>
  left >= 0 && top >= 0 && left + width <= screen.width && top + height <= screen.height;

describe("吹き出しの位置", () => {
  it("最初は、指した場所の上に、線が見える間を空けて置く", () => {
    expect(placeBalloon(balloon, mark, null, screen)).toEqual({ left: 300, top: 216, ...balloon });
  });

  it("上に入らなければ下に、画面の端なら内側に寄せる", () => {
    const top = placeBalloon(balloon, { ...mark, top: 20 }, null, screen);
    expect(top.top).toBe(94);
    const right = placeBalloon(balloon, { ...mark, left: 950, width: 40 }, null, screen);
    expect(isInside(right)).toBe(true);
    expect(isApart(right, mark)).toBe(true);
  });

  it("動かした位置は、指した場所の中心を基準に付いていく", () => {
    const moved = { x: 150, y: 80 };
    const before = placeBalloon(balloon, mark, moved, screen);
    const after = placeBalloon(balloon, { ...mark, top: 250 }, moved, screen);
    expect(before).toMatchObject({ left: 550, top: 405 });
    expect(after.top).toBe(before.top - 50);
  });

  it("狭い画面で見ても、画面の外に出ない", () => {
    const phone = { width: 375, height: 600 };
    const box = placeBalloon(balloon, mark, { x: 600, y: -900 }, phone);
    expect(box).toMatchObject({ left: 375 - 200 - 8, top: 8 });
  });

  it("画面いっぱいの囲みでも、画面の中に置く", () => {
    expect(isInside(placeBalloon(balloon, { left: 0, top: 0, ...screen }, null, screen))).toBe(true);
  });
});

describe("詳しい表示と入力欄の位置", () => {
  it("どこに指摘しても、できるだけ指した場所を隠さない", () => {
    for (const left of [0, 300, 780]) {
      for (const top of [0, 100, 300, 640]) {
        const at = { ...mark, left, top };
        const small = placeBalloon(balloon, at, null, screen);
        for (const size of [{ width: 300, height: 160 }, { width: 300, height: 240 }]) {
          const card = placeDetail(size, small, at, screen);
          expect([left, top, isApart(card, at), isInside(card)]).toEqual([left, top, true, true]);
          const form = placeForm(size, at, screen);
          expect([left, top, isApart(form, at), isInside(form)]).toEqual([left, top, true, true]);
        }
      }
    }
  });
});

describe("線", () => {
  it("向かい合う縁どうしを結ぶ", () => {
    const [from, to] = connect(mark, { left: 300, top: 216, ...balloon })!;
    expect(from.y).toBe(300);
    expect(to.y).toBe(276);
    expect(from.x).toBe(to.x);
  });

  it("斜めのときは、角の丸みの上につなぐ", () => {
    const [from, to] = connect(mark, { left: 700, top: 500, ...balloon })!;
    expect(Math.hypot(from.x - 490, from.y - 340)).toBeCloseTo(10);
    expect(Math.hypot(to.x - 710, to.y - 510)).toBeCloseTo(10);
  });

  it("1点を指したときは、その点から伸ばす。重なっていれば引かない", () => {
    const point = { left: 50, top: 40, width: 0, height: 0 };
    expect(connect(point, mark)![0]).toEqual({ x: 50, y: 40 });
    expect(connect(mark, { ...mark, left: 350 })).toBeNull();
  });
});
