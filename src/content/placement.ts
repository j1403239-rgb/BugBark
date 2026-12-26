import { clampToBox, type Point, referenceBox, toPoint } from "../core/position";
import type { Target } from "../core/types";

/**
 * visible: 印を出せる
 * offscreen: スクロールすれば見える
 * hidden: 閉じたメニューの中など、スクロールしても見えない
 */
export type Placement = { status: "visible"; point: Point } | { status: "offscreen" | "hidden" };

const HIDDEN: Placement = { status: "hidden" };
const OFFSCREEN: Placement = { status: "offscreen" };

export function placeTarget(element: Element, target: Target): Placement {
  if (!isRendered(element)) return HIDDEN;
  const rect = element.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0 || isOutsidePage(rect)) return HIDDEN;

  const point = clampToBox(rect, toPoint(referenceBox(element), target.offset));
  let clipped = point.x < 0 || point.y < 0 || point.x > innerWidth || point.y > innerHeight;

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
    const outside = {
      x: point.x < box.left || point.x > box.right,
      y: point.y < box.top || point.y > box.bottom,
    };
    for (const [out, overflow] of [
      [outside.x, style.overflowX],
      [outside.y, style.overflowY],
    ] as const) {
      if (!out || overflow === "visible") continue;
      if (overflow === "hidden" || overflow === "clip") return HIDDEN;
      clipped = true;
    }
  }
  return clipped ? OFFSCREEN : { status: "visible", point };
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
