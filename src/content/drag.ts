import type { Point } from "../core/types";

/** これより小さい動きは、クリックとみなす */
export const DRAG_START = 5;

interface DragHandlers {
  onStart: () => void;
  /** 押したところからの移動量 */
  onMove: (by: Point) => void;
  onDrop: () => void;
}

/** つかんで動かせるようにする。動かさずに離したときは、ふつうのクリックになる */
export function makeDraggable(handle: HTMLElement, { onStart, onMove, onDrop }: DragHandlers): void {
  let from: Point | null = null;
  let moved = false;
  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    from = { x: event.clientX, y: event.clientY };
    moved = false;
    handle.setPointerCapture(event.pointerId);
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
