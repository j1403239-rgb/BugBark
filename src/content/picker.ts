import type { Box } from "../core/position";
import type { Point } from "../core/types";
import { h } from "../ui/dom";
import { DRAG_START } from "./drag";
import { type Layer, moveTo } from "./layer";
import { findAnchor, type Selection, select, selectPoint } from "./selection";

interface PickOptions {
  guide: string;
  /** at は、画面の上で選んだ範囲 */
  onPick: (selection: Selection, at: Box) => void;
  /** 選ばずに終わったとき */
  onCancel?: () => void;
}

/** これより小さい囲みは、引き損ねとみなす */
const MIN_SIZE = 10;

/**
 * 指摘する場所を選ぶ。クリックなら1点、ドラッグなら囲んだ範囲になる。
 * 透明な幕で受けるので、押せないボタンも選べ、ページのボタンは動かない。
 */
export class Picker {
  private stopCurrent: (() => void) | null = null;

  constructor(private readonly layer: Layer) {}

  get isActive(): boolean {
    return this.stopCurrent !== null;
  }

  start({ guide: text, onPick, onCancel }: PickOptions): void {
    this.stop();
    this.layer.clearNotice();
    const curtain = h("div", { className: "curtain" });
    const guide = h("div", { className: "guide" }, text);
    const frame = h("div", { className: "area", hidden: true });
    let from: Point | null = null;
    let picked: { selection: Selection; at: Box } | null = null;

    const drawnTo = ({ clientX: x, clientY: y }: MouseEvent): Box | null => {
      if (!from || Math.hypot(x - from.x, y - from.y) < DRAG_START) return null;
      return {
        left: Math.min(from.x, x),
        top: Math.min(from.y, y),
        width: Math.abs(x - from.x),
        height: Math.abs(y - from.y),
      };
    };
    const onMove = (event: PointerEvent) => {
      const drawn = drawnTo(event);
      frame.hidden = !drawn;
      if (drawn) moveTo(frame, drawn);
      this.layer.hover(drawn ? null : this.elementAt(event.clientX, event.clientY));
    };
    // ページのポップアップは、外側を押し終えると閉じることがある。閉じる前の、押した瞬間に記録する
    const onDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      const { clientX: x, clientY: y } = event;
      const element = this.elementAt(x, y);
      from = { x, y };
      picked = element && {
        selection: selectPoint(element, x, y),
        at: { left: x, top: y, width: 0, height: 0 },
      };
      curtain.setPointerCapture(event.pointerId);
    };
    const onUp = (event: PointerEvent) => {
      const drawn = drawnTo(event);
      from = null;
      frame.hidden = true;
      if (!drawn) return;
      const isDrawn = drawn.width >= MIN_SIZE && drawn.height >= MIN_SIZE;
      const element = isDrawn ? findAnchor(drawn, (x, y) => this.elementAt(x, y)) : null;
      picked = element && { selection: select(element, drawn), at: drawn };
    };
    const onClick = (event: MouseEvent) => {
      event.preventDefault();
      if (!picked) return;
      finish();
      onPick(picked.selection, picked.at);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      this.stop();
    };

    const finish = () => {
      window.removeEventListener("keydown", onKey, true);
      curtain.remove();
      guide.remove();
      frame.remove();
      this.layer.hover(null);
      this.stopCurrent = null;
    };

    curtain.addEventListener("pointermove", onMove);
    curtain.addEventListener("pointerdown", onDown);
    curtain.addEventListener("pointerup", onUp);
    curtain.addEventListener("click", onClick);
    // 引いている間に、ページの文字を選択しない
    curtain.addEventListener("mousedown", (event) => event.preventDefault());
    window.addEventListener("keydown", onKey, true);
    this.layer.root.append(curtain, frame, guide);
    this.stopCurrent = () => {
      finish();
      onCancel?.();
    };
  }

  stop(): void {
    this.stopCurrent?.();
  }

  private elementAt(x: number, y: number): Element | null {
    const element = document.elementsFromPoint(x, y).find((found) => found !== this.layer.host);
    if (!element) return null;
    // 図形の一部ではなく、アイコン全体を対象にする
    const icon = element instanceof SVGElement ? element.closest("svg") : null;
    const picked = icon ?? element;
    return picked === document.documentElement ? document.body : picked;
  }
}
