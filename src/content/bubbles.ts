import { KIND_LABELS } from "../core/annotation";
import { canModify } from "../core/permission";
import { clampToBox, type Point, referenceBox, toPoint } from "../core/position";
import { resolveTarget } from "../core/resolve";
import type { Annotation, DraftFile, Target } from "../core/types";
import { h } from "../ui/dom";
import { hash } from "./api";
import { type Layer, placeNear } from "./layer";

const SVG = "http://www.w3.org/2000/svg";

/** 指摘の対象1つ分の印。文字の入った吹き出しは、見えている最初の印にだけ付ける */
interface Spot {
  target: Target;
  element: Element | null;
  node: HTMLButtonElement;
  balloon: HTMLElement;
  meta: HTMLElement;
}

interface Bubble {
  author: string;
  annotation: Annotation;
  spots: Spot[];
}

interface Handlers {
  onEdit: (annotation: Annotation, elements: (Element | null)[], at: Point) => void;
  onDelete: (annotation: Annotation) => Promise<void>;
}

export class Bubbles {
  private bubbles: Bubble[] = [];
  private detail: { bubble: Bubble; spot: Spot; card: HTMLElement } | null = null;
  private resolving = false;
  private resolveAgain = false;
  /** 同じ指摘の印どうしをつなぐ線 */
  private readonly lines = document.createElementNS(SVG, "svg");

  constructor(
    private readonly layer: Layer,
    private readonly me: string,
    private readonly handlers: Handlers,
  ) {
    this.lines.setAttribute("class", "lines");
    this.layer.root.append(this.lines);
  }

  async show({ author, annotations }: DraftFile): Promise<void> {
    this.closeDetail();
    for (const spot of this.spots()) spot.node.remove();
    this.bubbles = annotations.map((annotation) => this.create(author, annotation));
    this.lines.after(...this.spots().map((spot) => spot.node));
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
          this.spots().map(async (spot) => {
            const result = await resolveTarget(spot.target, document, hash);
            spot.element = result.status === "found" ? result.element : null;
          }),
        );
        this.reposition();
      }
    } finally {
      this.resolving = false;
    }
  }

  reposition(): void {
    const lines: SVGLineElement[] = [];
    for (const bubble of this.bubbles) {
      const points: Point[] = [];
      for (const spot of bubble.spots) {
        const { element, node, balloon, meta } = spot;
        const point = element && visiblePoint(element, spot.target);
        node.hidden = !point;
        if (!point) continue;
        balloon.hidden = points.length > 0;
        meta.textContent = summarize(bubble);
        node.style.left = `${point.x}px`;
        node.style.top = `${point.y}px`;
        node.classList.toggle("below", point.y < 72);
        node.classList.toggle("leftward", point.x > innerWidth - 220);
        const previous = points.at(-1);
        if (previous) lines.push(drawLine(previous, point));
        points.push(point);
      }
    }
    this.lines.replaceChildren(...lines);
    if (this.detail?.spot.node.hidden) this.closeDetail();
    else if (this.detail) this.placeDetail();
  }

  closeDetail(): void {
    if (!this.detail) return;
    this.detail.card.remove();
    this.detail = null;
    this.layer.outline([]);
  }

  private spots(): Spot[] {
    return this.bubbles.flatMap((bubble) => bubble.spots);
  }

  private create(author: string, annotation: Annotation): Bubble {
    const numbered = annotation.targets.length > 1;
    const bubble: Bubble = { author, annotation, spots: [] };
    bubble.spots = annotation.targets.map((target, i) => {
      const meta = h("span", { className: "meta" });
      const balloon = h(
        "span",
        { className: "balloon" },
        meta,
        h("span", { className: "excerpt" }, annotation.comment),
      );
      const node = h(
        "button",
        { type: "button", className: numbered ? "bubble numbered" : "bubble", hidden: true },
        h("span", { className: "dot" }, numbered && String(i + 1)),
        balloon,
      );
      node.ariaLabel = `${numbered ? `${i + 1}番の対象: ` : ""}${annotation.comment}`;
      const spot: Spot = { target, element: null, node, balloon, meta };
      node.addEventListener("click", () => {
        const wasOpen = this.detail?.spot === spot;
        this.closeDetail();
        if (!wasOpen) this.openDetail(bubble, spot);
      });
      return spot;
    });
    return bubble;
  }

  private openDetail(bubble: Bubble, spot: Spot): void {
    const { annotation } = bubble;
    const field = (title: string, text: string | undefined) =>
      text ? h("div", { className: "field" }, h("strong", {}, title), h("p", {}, text)) : null;
    const problem = h("p", { className: "problem", hidden: true });
    const close = h("button", { type: "button" }, "閉じる");
    const actions = h("div", { className: "actions" }, close);
    const card = h(
      "div",
      { className: "card detail" },
      h("div", { className: "meta" }, summarize(bubble)),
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
        const { left, top } = spot.node.getBoundingClientRect();
        this.closeDetail();
        const elements = bubble.spots.map(({ element }) => element);
        this.handlers.onEdit(annotation, elements, { x: left, y: top });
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

    this.detail = { bubble, spot, card };
    this.layer.root.append(card);
    this.layer.outline(bubble.spots.map(({ element }) => element));
    this.placeDetail();
  }

  private placeDetail(): void {
    if (!this.detail) return;
    const { spot, card } = this.detail;
    placeNear(card, Number.parseFloat(spot.node.style.left), Number.parseFloat(spot.node.style.top));
  }
}

/** 例: 「下書き・不具合・2か所」。一部しか見つからないときは、それも伝える */
function summarize({ annotation, spots }: Bubble): string {
  const missing = spots.filter(({ element }) => !element).length;
  const places = spots.length > 1 ? `・${spots.length}か所` : "";
  const note = spots.length > 1 && missing > 0 ? `（${missing}か所は見つかりません）` : "";
  return `下書き・${KIND_LABELS[annotation.kind]}${places}${note}`;
}

function drawLine(from: Point, to: Point): SVGLineElement {
  const line = document.createElementNS(SVG, "line");
  const ends = { x1: from.x, y1: from.y, x2: to.x, y2: to.y };
  for (const [name, value] of Object.entries(ends)) line.setAttribute(name, String(value));
  return line;
}

/** 印を出す点。隠れている要素や、スクロールで見えない場所のときは null */
function visiblePoint(element: Element, target: Target): Point | null {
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
