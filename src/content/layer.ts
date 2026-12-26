import { h } from "../ui/dom";
import { STYLES } from "./styles";

declare const __SHADOW_MODE__: ShadowRootMode;

const TAG = "bugbark-root";

/** 吹き出しを描く層。ページの見た目と干渉しないよう Shadow DOM に入れる */
export class Layer {
  readonly host = document.createElement(TAG);
  readonly root = this.host.attachShadow({ mode: __SHADOW_MODE__ });
  private readonly hovered: Frame = createFrame();
  private selected: Frame[] = [];

  constructor() {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(STYLES);
    this.root.adoptedStyleSheets = [sheet];
    this.root.append(this.hovered.node);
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

  /** マウスの下にある要素を囲む */
  hover(element: Element | null): void {
    this.hovered.element = element;
    updateFrame(this.hovered);
  }

  /** 選んだ要素を囲む。2つ以上なら番号を付ける。見つからない要素は番号だけ飛ばす */
  outline(elements: (Element | null)[]): void {
    for (const frame of this.selected) frame.node.remove();
    this.selected = elements.map((element, i) => {
      const frame = createFrame(element);
      if (elements.length > 1) frame.node.dataset.number = String(i + 1);
      return frame;
    });
    this.root.prepend(...this.selected.map((frame) => frame.node));
    this.updateOutline();
  }

  updateOutline(): void {
    for (const frame of [this.hovered, ...this.selected]) updateFrame(frame);
  }
}

interface Frame {
  node: HTMLElement;
  element: Element | null;
}

function createFrame(element: Element | null = null): Frame {
  return { node: h("div", { className: "highlight", hidden: true }), element };
}

function updateFrame({ node, element }: Frame): void {
  const rect = element?.isConnected ? element.getBoundingClientRect() : null;
  node.hidden = !rect?.width || !rect.height;
  if (!rect) return;
  // 番号の札は要素の文字を隠さないよう枠の上に出す。上に余裕がなければ中に入れる
  node.classList.toggle("at-top", rect.top < 20);
  Object.assign(node.style, {
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
  });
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
