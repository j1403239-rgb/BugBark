import { h } from "../ui/dom";
import { STYLES } from "./styles";

declare const __SHADOW_MODE__: ShadowRootMode;

const TAG = "bugbark-root";

/** 吹き出しを描く層。ページの見た目と干渉しないよう Shadow DOM に入れる */
export class Layer {
  readonly host = document.createElement(TAG);
  readonly root = this.host.attachShadow({ mode: __SHADOW_MODE__ });
  private readonly highlight = h("div", { className: "highlight", hidden: true });
  private highlighted: Element | null = null;

  constructor() {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(STYLES);
    this.root.adoptedStyleSheets = [sheet];
    this.root.append(this.highlight);
    // コメントを書いているときに、ページ側のショートカットが動かないようにする
    for (const type of ["keydown", "keyup", "keypress", "input", "paste", "copy", "cut"]) {
      this.root.addEventListener(type, (event) => event.stopPropagation());
    }
    for (const old of document.querySelectorAll(TAG)) old.remove();
    this.attach();
  }

  /** ページの作り直しで層ごと消されたときに戻す */
  attach(): void {
    if (!this.host.isConnected) document.documentElement.append(this.host);
  }

  outline(element: Element | null): void {
    this.highlighted = element;
    this.updateOutline();
  }

  updateOutline(): void {
    const rect = this.highlighted?.isConnected ? this.highlighted.getBoundingClientRect() : null;
    this.highlight.hidden = !rect;
    if (!rect) return;
    Object.assign(this.highlight.style, {
      left: `${rect.left}px`,
      top: `${rect.top}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
    });
  }
}

/** 画面からはみ出さない位置に、指した点のそばへ置く */
export function placeNear(card: HTMLElement, x: number, y: number): void {
  const margin = 12;
  const { width, height } = card.getBoundingClientRect();
  const fits = (value: number, size: number, limit: number) =>
    Math.max(margin, Math.min(value, limit - size - margin));
  const right = x + margin + width <= innerWidth - margin ? x + margin : x - margin - width;
  card.style.left = `${fits(right, width, innerWidth)}px`;
  card.style.top = `${fits(y + margin, height, innerHeight)}px`;
}
