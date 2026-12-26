import { KIND_LABELS } from "../core/annotation";
import { canModify } from "../core/permission";
import { clampToBox, type Point, referenceBox, toPoint } from "../core/position";
import { resolveTarget } from "../core/resolve";
import type { Annotation, DraftFile } from "../core/types";
import { h } from "../ui/dom";
import { hash } from "./api";
import { type Layer, placeNear } from "./layer";

interface Bubble {
  author: string;
  annotation: Annotation;
  element: Element | null;
  node: HTMLButtonElement;
}

interface Handlers {
  onEdit: (annotation: Annotation, at: Point) => void;
  onDelete: (annotation: Annotation) => Promise<void>;
}

export class Bubbles {
  private bubbles: Bubble[] = [];
  private detail: { bubble: Bubble; card: HTMLElement } | null = null;
  private resolving = false;
  private resolveAgain = false;

  constructor(
    private readonly layer: Layer,
    private readonly me: string,
    private readonly handlers: Handlers,
  ) {}

  async show({ author, annotations }: DraftFile): Promise<void> {
    this.closeDetail();
    for (const bubble of this.bubbles) bubble.node.remove();
    this.bubbles = annotations.map((annotation) => this.create(author, annotation));
    this.layer.root.append(...this.bubbles.map((bubble) => bubble.node));
    await this.resolve();
  }

  /** 対象の要素を探し直す。同時に何度も呼ばれたら、終わったあとに1回だけやり直す */
  async resolve(): Promise<void> {
    this.resolveAgain = true;
    if (this.resolving) return;
    this.resolving = true;
    try {
      while (this.resolveAgain) {
        this.resolveAgain = false;
        await Promise.all(
          this.bubbles.map(async (bubble) => {
            const result = await resolveTarget(bubble.annotation.target, document, hash);
            bubble.element = result.status === "found" ? result.element : null;
          }),
        );
        this.reposition();
      }
    } finally {
      this.resolving = false;
    }
  }

  reposition(): void {
    for (const { annotation, element, node } of this.bubbles) {
      const point = element && visiblePoint(element, annotation);
      node.hidden = !point;
      if (!point) continue;
      node.style.left = `${point.x}px`;
      node.style.top = `${point.y}px`;
      node.classList.toggle("below", point.y < 72);
      node.classList.toggle("leftward", point.x > innerWidth - 220);
    }
    if (this.detail?.bubble.node.hidden) this.closeDetail();
    else if (this.detail) this.placeDetail();
  }

  closeDetail(): void {
    this.detail?.card.remove();
    this.detail = null;
  }

  private create(author: string, annotation: Annotation): Bubble {
    const node = h(
      "button",
      { type: "button", className: "bubble", hidden: true },
      h("span", { className: "dot" }),
      h(
        "span",
        { className: "balloon" },
        h("span", { className: "meta" }, `下書き・${KIND_LABELS[annotation.kind]}`),
        h("span", { className: "excerpt" }, annotation.comment),
      ),
    );
    const bubble: Bubble = { author, annotation, element: null, node };
    node.addEventListener("click", () => {
      const wasOpen = this.detail?.bubble === bubble;
      this.closeDetail();
      if (!wasOpen) this.openDetail(bubble);
    });
    return bubble;
  }

  private openDetail(bubble: Bubble): void {
    const { annotation } = bubble;
    const field = (title: string, text: string | undefined) =>
      text ? h("div", { className: "field" }, h("strong", {}, title), h("p", {}, text)) : null;
    const problem = h("p", { className: "problem", hidden: true });
    const close = h("button", { type: "button" }, "閉じる");
    const actions = h("div", { className: "actions" }, close);
    const card = h(
      "div",
      { className: "card detail" },
      h("div", { className: "meta" }, `下書き・${KIND_LABELS[annotation.kind]}`),
      h("p", { className: "comment" }, annotation.comment),
      field("操作手順", annotation.steps),
      field("期待する動き", annotation.expected),
      problem,
      actions,
    );
    close.addEventListener("click", () => this.closeDetail());

    if (canModify(bubble.author, this.me)) {
      const edit = h("button", { type: "button" }, "直す");
      const remove = h("button", { type: "button", className: "danger" }, "消す");
      edit.addEventListener("click", () => {
        const { left, top } = bubble.node.getBoundingClientRect();
        this.closeDetail();
        this.handlers.onEdit(annotation, { x: left, y: top });
      });
      let confirmed = false;
      remove.addEventListener("click", async () => {
        if (!confirmed) {
          confirmed = true;
          remove.textContent = "本当に消す";
          return;
        }
        remove.disabled = true;
        try {
          await this.handlers.onDelete(annotation);
        } catch (error) {
          problem.textContent = error instanceof Error ? error.message : "消せませんでした。";
          problem.hidden = false;
          remove.disabled = false;
        }
      });
      actions.prepend(remove, edit);
    }

    this.detail = { bubble, card };
    this.layer.root.append(card);
    this.placeDetail();
  }

  private placeDetail(): void {
    if (!this.detail) return;
    const { bubble, card } = this.detail;
    placeNear(card, Number.parseFloat(bubble.node.style.left), Number.parseFloat(bubble.node.style.top));
  }
}

/** 吹き出しを出す点。隠れている要素や、スクロールで見えない場所のときは null */
function visiblePoint(element: Element, { target }: Annotation): Point | null {
  if (!element.isConnected || !element.checkVisibility({ visibilityProperty: true })) return null;
  const rect = element.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return null;
  const point = clampToBox(rect, toPoint(referenceBox(element), target.offset));
  if (point.x < 0 || point.y < 0 || point.x > innerWidth || point.y > innerHeight) return null;

  for (let node = element.parentElement; node && node !== document.body; node = node.parentElement) {
    if (getComputedStyle(node).overflow === "visible") continue;
    const box = node.getBoundingClientRect();
    if (point.x < box.left || point.x > box.right || point.y < box.top || point.y > box.bottom) return null;
  }
  return point;
}
