import { type Box, centerOf, clampToBox, pointBox, referenceBox, toBox, toPoint } from "../core/position";
import type { Target } from "../core/types";

/**
 * visible: 印を出せる。mark は指した場所の全体、shown はスクロール枠に隠れた分を除いた部分
 * offscreen: スクロールすれば見える
 * hidden: 閉じたメニューの中など、スクロールしても見えない
 */
export type Placement =
  | { status: "visible"; mark: Box; shown: Box }
  | { status: "offscreen" | "hidden" };

/** 指した場所。囲んだ範囲か、1点（大きさ0） */
export function boxOf(element: Element, { offset, area }: Pick<Target, "offset" | "area">): Box {
  const reference = referenceBox(element);
  if (area) return toBox(reference, area);
  return pointBox(clampToBox(element.getBoundingClientRect(), toPoint(reference, offset)));
}

const HIDDEN: Placement = { status: "hidden" };
const OFFSCREEN: Placement = { status: "offscreen" };

const AXES = [
  { start: "left", length: "width", overflow: "overflowX" },
  { start: "top", length: "height", overflow: "overflowY" },
] as const;
type Axis = (typeof AXES)[number];

export function placeTarget(element: Element, target: Target): Placement {
  if (!isRendered(element)) return HIDDEN;
  const rect = element.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0 || isOutsidePage(rect)) return HIDDEN;

  const mark = boxOf(element, target);
  // 要素からはみ出して囲んだ分は、見えているかどうかの判断に使わない
  const core = target.area ? intersect(mark, rect) : mark;
  const shown = { ...mark };
  const screen = { left: 0, top: 0, width: innerWidth, height: innerHeight };
  let clipped = AXES.some((axis) => isOutside(core, screen, axis));

  let { position } = getComputedStyle(element);
  for (
    let node = element.parentElement;
    node && node !== document.body && position !== "fixed";
    node = node.parentElement
  ) {
    const style = getComputedStyle(node);
    // absolute の要素は、位置の基準にならない祖先には切り取られない
    if (position === "absolute" && style.position === "static") continue;
    position = style.position;
    const box = node.getBoundingClientRect();
    for (const axis of AXES) {
      const overflow = style[axis.overflow];
      if (overflow === "visible") continue;
      if (!isOutside(core, box, axis)) cut(shown, core, box, axis);
      else if (overflow === "hidden" || overflow === "clip") return HIDDEN;
      else clipped = true;
    }
  }
  return clipped ? OFFSCREEN : { status: "visible", mark, shown };
}

function intersect(a: Box, b: Box): Box {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const width = Math.min(a.left + a.width, b.left + b.width) - left;
  const height = Math.min(a.top + a.height, b.top + b.height) - top;
  return width > 0 && height > 0 ? { left, top, width, height } : pointBox(clampToBox(b, centerOf(a)));
}

function isOutside(core: Box, box: Box, { start, length }: Axis): boolean {
  const [from, to] = [box[start], box[start] + box[length]];
  const [first, last] = [core[start], core[start] + core[length]];
  return first === last ? first < from || first > to : last <= from || first >= to;
}

/** 要素がスクロール枠などに隠れている側だけ、囲みも切り取る */
function cut(shown: Box, core: Box, box: Box, { start, length }: Axis): void {
  const [from, to] = [box[start], box[start] + box[length]];
  let [first, last] = [shown[start], shown[start] + shown[length]];
  if (core[start] < from) first = Math.max(first, from);
  if (core[start] + core[length] > to) last = Math.min(last, to);
  shown[start] = first;
  shown[length] = last - first;
}

function isRendered(element: Element): boolean {
  if (!element.isConnected || !element.checkVisibility({ visibilityProperty: true })) return false;
  // 透明なメニューの中は見えない。ただし、要素そのものだけが透明なのはよくある作り（ファイル選択など）
  return element.parentElement?.checkVisibility({ opacityProperty: true }) ?? true;
}

/** 画面の外に追い出してある、引き出し式のメニューなど */
function isOutsidePage(rect: DOMRect): boolean {
  const { scrollWidth, scrollHeight } = document.documentElement;
  return (
    rect.right + scrollX <= 0 ||
    rect.bottom + scrollY <= 0 ||
    rect.left + scrollX >= Math.max(scrollWidth, innerWidth) ||
    rect.top + scrollY >= Math.max(scrollHeight, innerHeight)
  );
}
