import { type Box, centerOf } from "./position";
import type { Point, Size } from "./types";

/** 画面の端との間隔 */
const MARGIN = 8;
/** 指した場所と吹き出しの間。線が見える長さを空ける */
const GAP = 24;
/** 囲みと吹き出しの角の丸み。線を角の丸みに合わせてつなぐのに使う */
export const CORNER = 10;

function fit({ x, y }: Point, size: Size, screen: Size): Box {
  const clamp = (value: number, length: number, limit: number) =>
    Math.max(MARGIN, Math.min(value, limit - length - MARGIN));
  return { left: clamp(x, size.width, screen.width), top: clamp(y, size.height, screen.height), ...size };
}

function isApart(a: Box, b: Box, gap = 0): boolean {
  return (
    a.left + a.width + gap <= b.left ||
    b.left + b.width + gap <= a.left ||
    a.top + a.height + gap <= b.top ||
    b.top + b.height + gap <= a.top
  );
}

function sidesOf(mark: Box, size: Size) {
  return {
    above: { x: mark.left, y: mark.top - GAP - size.height },
    below: { x: mark.left, y: mark.top + mark.height + GAP },
    right: { x: mark.left + mark.width + GAP, y: mark.top },
    left: { x: mark.left - GAP - size.width, y: mark.top },
  };
}

/** 候補を順に試し、指した場所を隠さない最初のものを選ぶ */
function choose(candidates: Point[], size: Size, mark: Box, screen: Size): Box | undefined {
  return candidates.map((at) => fit(at, size, screen)).find((box) => isApart(box, mark, GAP / 2));
}

/** 吹き出しの位置。動かしてあればその位置に、なければ指した場所のそばに置く。画面の外には出さない */
export function placeBalloon(size: Size, mark: Box, moved: Point | null, screen: Size): Box {
  if (moved) {
    const { x, y } = centerOf(mark);
    return fit({ x: x + moved.x, y: y + moved.y }, size, screen);
  }
  const { above, below, right, left } = sidesOf(mark, size);
  // 画面いっぱいの囲みでは、囲みの内側に置く
  const inside = { x: mark.left + GAP / 2, y: mark.top + GAP / 2 };
  return choose([above, below, right, left], size, mark, screen) ?? fit(inside, size, screen);
}

/** 吹き出しを開いた詳しい表示。吹き出しの場所から、指した場所を隠さない向きに広げる */
export function placeDetail(size: Size, balloon: Box, mark: Box, screen: Size): Box {
  const { left, top } = balloon;
  const x = left + balloon.width - size.width;
  const y = top + balloon.height - size.height;
  const { above, below, right, left: side } = sidesOf(mark, size);
  const candidates = [{ x: left, y: top }, { x: left, y }, { x, y: top }, { x, y }, right, side, below, above];
  return choose(candidates, size, mark, screen) ?? fit({ x: left, y: top }, size, screen);
}

/** 入力欄の位置。指した場所の横に置く */
export function placeForm(size: Size, mark: Box, screen: Size): Box {
  const { above, below, right, left } = sidesOf(mark, size);
  return choose([right, left, below, above], size, mark, screen) ?? fit(right, size, screen);
}

/** 2つの箱の、向かい合う端どうしを結ぶ。重なっているときは結ばない */
export function connect(a: Box, b: Box): [Point, Point] | null {
  if (!isApart(a, b)) return null;
  const start = nearest(a, nearest(b, centerOf(a)));
  return [start, nearest(b, start)];
}

/** 角の丸い箱の縁で、point にいちばん近いところ */
function nearest({ left, top, width, height }: Box, point: Point): Point {
  const radius = Math.min(CORNER, width / 2, height / 2);
  const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);
  const core = {
    x: clamp(point.x, left + radius, left + width - radius),
    y: clamp(point.y, top + radius, top + height - radius),
  };
  const distance = Math.hypot(point.x - core.x, point.y - core.y);
  if (distance <= radius) return point;
  const ratio = radius / distance;
  return { x: core.x + (point.x - core.x) * ratio, y: core.y + (point.y - core.y) * ratio };
}
