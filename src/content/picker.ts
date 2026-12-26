import { h } from "../ui/dom";
import type { Layer } from "./layer";

/** 指摘する要素を選ぶ。透明な幕で受けるので、押せないボタンも選べ、ページのボタンは動かない */
export class Picker {
  private stopCurrent: (() => void) | null = null;

  constructor(private readonly layer: Layer) {}

  start(onPick: (element: Element, x: number, y: number) => void): void {
    this.stop();
    const curtain = h("div", { className: "curtain" });
    const guide = h("div", { className: "guide" }, "指摘したい場所をクリックしてください（Escでやめる）");

    const onMove = (event: PointerEvent) =>
      this.layer.outline(this.elementAt(event.clientX, event.clientY));
    const onClick = (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const element = this.elementAt(event.clientX, event.clientY);
      this.stop();
      if (element) onPick(element, event.clientX, event.clientY);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      this.stop();
    };

    curtain.addEventListener("pointermove", onMove);
    curtain.addEventListener("click", onClick);
    window.addEventListener("keydown", onKey, true);
    this.layer.root.append(curtain, guide);
    this.stopCurrent = () => {
      window.removeEventListener("keydown", onKey, true);
      curtain.remove();
      guide.remove();
      this.layer.outline(null);
    };
  }

  stop(): void {
    this.stopCurrent?.();
    this.stopCurrent = null;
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
