import { HOST_TAG } from "../core/host";
import type { Box } from "../core/position";
import type { Size } from "../core/types";
import { h } from "../ui/dom";
import { boxesOf, type Mark } from "./placement";
import { STYLES } from "./styles";

declare const __SHADOW_MODE__: ShadowRootMode;

/** ページ側の「外側を押したら閉じる」処理などに、吹き出しの操作を伝えない */
const PRIVATE_EVENTS = [
  ...["keydown", "keyup", "keypress", "input", "paste", "copy", "cut"],
  ...["pointerdown", "pointerup", "mousedown", "mouseup", "click", "contextmenu", "touchstart", "focusin"],
];

/** 吹き出しを描く層。ページの見た目と干渉しないよう Shadow DOM に入れる */
export class Layer {
  readonly host = document.createElement(HOST_TAG);
  readonly root = this.host.attachShadow({ mode: __SHADOW_MODE__ });
  private readonly styles = createSheet(STYLES);
  /** 表示をまとめて消している間だけ重ねる */
  private readonly hiding = createSheet(":host { display: none !important; }");
  private selected: Frame[] = [];
  private notice: HTMLElement | null = null;
  /** 開いている順に並べた、ページを覆うポップアップ */
  private dialogs: Element[] = [];

  constructor() {
    this.root.adoptedStyleSheets = [this.styles];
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

  get isHidden(): boolean {
    return this.root.adoptedStyleSheets.includes(this.hiding);
  }

  /** 書きかけや開いている一覧はそのままにして、見た目だけをまとめて消す */
  setHidden(hidden: boolean): void {
    this.root.adoptedStyleSheets = hidden ? [this.styles, this.hiding] : [this.styles];
  }

  /** 画面の上に、短い知らせを出す */
  notify(text: string): void {
    this.clearNotice();
    const notice = h("div", { className: "guide", role: "status" }, text);
    this.notice = notice;
    this.root.append(notice);
    setTimeout(() => notice.remove(), 5000);
  }

  clearNotice(): void {
    this.notice?.remove();
  }

  private keepFocus(change: () => void): void {
    const active = this.root.activeElement;
    change();
    if (active instanceof HTMLElement) active.focus();
  }

  /** 選んだ場所を、囲んだとおりの枠か、点で示す。2つ以上なら番号を付ける。見つからないものは番号だけ飛ばす */
  outline(marks: (Mark | null)[]): void {
    for (const frame of this.selected) frame.node.remove();
    this.selected = marks.map((mark, i) => {
      const frame = createFrame(mark);
      if (marks.length > 1) frame.node.dataset.number = String(i + 1);
      return frame;
    });
    this.root.prepend(...this.selected.map((frame) => frame.node));
    this.updateOutline();
  }

  updateOutline(): void {
    for (const frame of this.selected) updateFrame(frame);
  }
}

function createSheet(css: string): CSSStyleSheet {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  return sheet;
}

interface Frame {
  node: HTMLElement;
  mark: Mark | null;
}

function createFrame(mark: Mark | null): Frame {
  return { node: h("div", { className: mark?.place.area ? "selected area" : "selected point", hidden: true }), mark };
}

function updateFrame({ node, mark }: Frame): void {
  const size = mark && sizeOf(mark.element);
  node.hidden = !size?.width || !size.height;
  if (!mark || node.hidden) return;
  const [box] = boxesOf(mark);
  // 番号の札は要素の文字を隠さないよう枠の上に出す。上に余裕がなければ中に入れる
  node.classList.toggle("at-top", box.top < 20);
  moveTo(node, box);
}

export function moveTo(node: HTMLElement, { left, top, width, height }: Box): void {
  Object.assign(node.style, {
    left: `${left}px`,
    top: `${top}px`,
    width: `${width}px`,
    height: `${height}px`,
  });
}

/** その人の色で描く。中の要素にも伝わる */
export function setColor(node: HTMLElement | SVGElement, color: string): void {
  node.style.setProperty("--color", color);
}

export const screenSize = (): Size => ({ width: innerWidth, height: innerHeight });

export function sizeOf(node: Element): Size {
  const { width, height } = node.getBoundingClientRect();
  return { width, height };
}

/** 大きさは中身に任せて、位置だけを決める */
export function placeAt(node: HTMLElement, { left, top }: Box): void {
  node.style.left = `${left}px`;
  node.style.top = `${top}px`;
}
