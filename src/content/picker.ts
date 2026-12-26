import { h } from "../ui/dom";
import type { Layer } from "./layer";

/** 指摘する要素を選ぶ。透明な幕で受けるので、押せないボタンも選べ、ページのボタンは動かない */
interface PickOptions {
  guide: string;
  onPick: (element: Element, x: number, y: number) => void;
  /** 選ばずに終わったとき */
  onCancel?: () => void;
}

export class Picker {
  private stopCurrent: (() => void) | null = null;

  constructor(private readonly layer: Layer) {}

  get isActive(): boolean {
    return this.stopCurrent !== null;
  }

  start({ guide: text, onPick, onCancel }: PickOptions): void {
    this.stop();
    const curtain = h("div", { className: "curtain" });
    const guide = h("div", { className: "guide" }, text);

    const onMove = (event: PointerEvent) =>
      this.layer.hover(this.elementAt(event.clientX, event.clientY));
    const onClick = (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const element = this.elementAt(event.clientX, event.clientY);
      if (!element) return this.stop();
      finish();
      onPick(element, event.clientX, event.clientY);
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
      this.layer.hover(null);
      this.stopCurrent = null;
    };

    curtain.addEventListener("pointermove", onMove);
    curtain.addEventListener("click", onClick);
    window.addEventListener("keydown", onKey, true);
    this.layer.root.append(curtain, guide);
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
