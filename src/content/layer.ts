import { HOST_TAG } from "../core/host";
import { h } from "../ui/dom";
import { STYLES } from "./styles";

declare const __SHADOW_MODE__: ShadowRootMode;

/** ページ側の「外側を押したら閉じる」処理などに、吹き出しの操作を伝えない */
const PRIVATE_EVENTS = [
  ...["keydown", "keyup", "keypress", "input", "paste", "copy", "cut"],
  ...["pointerdown", "pointerup", "mousedown", "mouseup", "click", "touchstart", "focusin"],
];

/** 吹き出しを描く層。ページの見た目と干渉しないよう Shadow DOM に入れる */
export class Layer {
  readonly host = document.createElement(HOST_TAG);
  readonly root = this.host.attachShadow({ mode: __SHADOW_MODE__ });
  private readonly hovered: Frame = createFrame();
  private selected: Frame[] = [];
  private notice: HTMLElement | null = null;
  /** 開いている順に並べた、ページを覆うポップアップ */
  private dialogs: Element[] = [];

  constructor() {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(STYLES);
    this.root.adoptedStyleSheets = [sheet];
    this.root.append(this.hovered.node);
    for (const type of PRIVATE_EVENTS) {
      this.root.addEventListener(type, (event) => event.stopPropagation());
    }
    for (const old of document.querySelectorAll(HOST_TAG)) old.remove();
    // ページのポップアップと同じ「最前面」に描く
    this.host.popover = "manual";
    this.attach();
  }

  /**
   * 層をあるべき場所に置く。ページの作り直しで消されたときは戻す。
   * ページを覆う <dialog> が開いている間は、その外側を操作できないので、中に移す。
   */
  attach(): void {
    const open = [...document.querySelectorAll("dialog:modal")];
    this.dialogs = [
      ...this.dialogs.filter((dialog) => open.includes(dialog)),
      ...open.filter((dialog) => !this.dialogs.includes(dialog)),
    ];
    const parent = this.dialogs.at(-1) ?? document.documentElement;
    if (this.host.parentElement !== parent) {
      this.keepFocus(() => {
        parent.append(this.host);
        this.host.showPopover();
      });
    } else if (!this.host.matches(":popover-open")) this.host.showPopover();
  }

  /** ページのポップアップが開いたあとに、その上へ出し直す */
  raise(): void {
    this.attach();
    this.keepFocus(() => {
      this.host.hidePopover();
      this.host.showPopover();
    });
  }

  /** 画面の上に、短い知らせを出す */
  notify(text: string): void {
    this.notice?.remove();
    const notice = h("div", { className: "guide", role: "status" }, text);
    this.notice = notice;
    this.root.append(notice);
    setTimeout(() => notice.remove(), 5000);
  }

  private keepFocus(change: () => void): void {
    const active = this.root.activeElement;
    change();
    if (active instanceof HTMLElement) active.focus();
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
