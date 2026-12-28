import type { Point } from "../core/types";

/** これより小さい動きは、クリックとみなす */
export const DRAG_START = 5;

interface DragHandlers {
  onStart: () => void;
  /** 押したところからの移動量 */
  onMove: (by: Point) => void;
  onDrop: () => void;
}

/** 中にあるボタンとスクロールバーは、つかむ場所にしない */
function isControl(handle: HTMLElement, { target, clientX }: PointerEvent): boolean {
  if (target !== handle) return target instanceof Element && target.closest("button") !== handle.closest("button");
  const contentRight = handle.getBoundingClientRect().left + handle.clientLeft + handle.clientWidth;
  return handle.scrollHeight > handle.clientHeight && clientX >= contentRight;
}

/** つかんで動かせるようにする。動かさずに離したときは、ふつうのクリックになる */
export function makeDraggable(handle: HTMLElement, { onStart, onMove, onDrop }: DragHandlers): void {
  let from: Point | null = null;
  let moved = false;
  let pointerId = 0;
  handle.addEventListener("pointerdown", (event) => {
    moved = false;
    if (event.button !== 0 || isControl(handle, event)) return;
    from = { x: event.clientX, y: event.clientY };
    pointerId = event.pointerId;
    handle.setPointerCapture(pointerId);
  });
  handle.addEventListener("mousedown", (event) => {
    if (!from) return;
    // 止めないと、動かした瞬間に、後ろにあったページのリンクや画像のドラッグが始まり、手から外れる
    if (event.detail <= 1 || handle instanceof HTMLButtonElement) return event.preventDefault();
    // 開いた吹き出しの文字は、ダブルクリックで選んでコピーできるように残す
    from = null;
    handle.releasePointerCapture(pointerId);
  });
  handle.addEventListener("pointermove", (event) => {
    if (!from) return;
    const by = { x: event.clientX - from.x, y: event.clientY - from.y };
    if (!moved) {
      if (Math.hypot(by.x, by.y) < DRAG_START) return;
      moved = true;
      onStart();
    }
    onMove(by);
  });
  handle.addEventListener("lostpointercapture", () => {
    from = null;
    if (moved) onDrop();
  });
  // 動かしたあとの click では開かない
  handle.addEventListener(
    "click",
    (event) => {
      if (moved && event.detail > 0) event.stopImmediatePropagation();
      moved = false;
    },
    { capture: true },
  );
}
