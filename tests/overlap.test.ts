import { describe, expect, it } from "vitest";
import { groupOverlapping } from "../src/core/overlap";
import type { Box } from "../src/core/position";

const box = (left: number, top: number, width: number, height: number): Box => ({ left, top, width, height });

describe("重なっている場所のまとめ", () => {
  it("重なっているものだけをまとめ、元の順に並べる", () => {
    const places = [[box(0, 0, 100, 50)], [box(300, 0, 100, 50)], [box(10, 5, 100, 50)], [box(305, 5, 80, 40)]];
    expect(groupOverlapping(places)).toEqual([[0, 2], [1, 3]]);
  });

  it("大きい枠の中の小さい枠も、同じ場所とみなす", () => {
    expect(groupOverlapping([[box(0, 0, 600, 400)], [box(50, 50, 40, 20)]])).toEqual([[0, 1]]);
  });

  it("となりの行の枠と少し触れているだけなら、分ける", () => {
    expect(groupOverlapping([[box(0, 0, 200, 40)], [box(0, 30, 200, 40)]])).toEqual([[0], [1]]);
  });

  it("あとから間をつなぐものがあれば、1つにまとめる", () => {
    expect(groupOverlapping([[box(0, 0, 50, 50)], [box(60, 0, 50, 50)], [box(0, 0, 110, 50)]])).toEqual([[0, 1, 2]]);
  });

  it("点は、丸と同じ大きさとみなす", () => {
    expect(groupOverlapping([[box(50, 50, 0, 0)], [box(52, 51, 0, 0)], [box(80, 50, 0, 0)]])).toEqual([[0, 1], [2]]);
    expect(groupOverlapping([[box(50, 50, 0, 0)], [box(0, 0, 100, 100)]])).toEqual([[0, 1]]);
  });

  it("行をまたいで分かれた枠は、どちらかが重なっていればまとめる", () => {
    expect(groupOverlapping([[box(300, 0, 100, 20), box(0, 30, 60, 20)], [box(5, 30, 40, 20)]])).toEqual([[0, 1]]);
  });

  it("画面にないものは、まとめない", () => {
    expect(groupOverlapping([[], [], [box(0, 0, 10, 10)]])).toEqual([[0], [1], [2]]);
  });
});
