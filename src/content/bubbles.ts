import { KIND_LABELS } from "../core/annotation";
import { type Change, CHANGE_LABELS, detectChanges } from "../core/changes";
import { canModify } from "../core/permission";
import type { Point } from "../core/position";
import { resolveTarget } from "../core/resolve";
import type { Annotation, DraftFile, Resolution, Target } from "../core/types";
import { describeWidthGap } from "../core/width";
import { confirmButton } from "../ui/confirm";
import { h } from "../ui/dom";
import type { Handlers, Located } from "./actions";
import { hash } from "./api";
import { currentEnvironment } from "../core/browser";
import { type Layer, placeNear } from "./layer";
import { type MissingItem, MissingList } from "./missing";
import { type Placement, placeTarget } from "./placement";

const SVG = "http://www.w3.org/2000/svg";

/** 読み込み中の一瞬だけ見つからないものを、一覧に出さないための待ち時間 */
const MISSING_DELAY = 1000;

type Status = Placement["status"] | Exclude<Resolution["status"], "found">;

/** 指摘の対象1つ分の印。文字の入った吹き出しは、見えている最初の印にだけ付ける */
interface Spot {
  target: Target;
  element: Element | null;
  status: Status;
  changes: Change[];
  missingSince: number | null;
  node: HTMLButtonElement;
  balloon: HTMLElement;
  meta: HTMLElement;
  tags: HTMLElement;
}

interface Bubble {
  author: string;
  annotation: Annotation;
  spots: Spot[];
}

export class Bubbles {
  private bubbles: Bubble[] = [];
  private detail: { bubble: Bubble; spot: Spot; card: HTMLElement } | null = null;
  private resolving = false;
  private resolveAgain = false;
  /** 同じ指摘の印どうしをつなぐ線 */
  private readonly lines = document.createElementNS(SVG, "svg");
  private readonly missingList: MissingList;

  constructor(
    private readonly layer: Layer,
    private readonly me: string,
    private readonly handlers: Handlers,
  ) {
    this.lines.setAttribute("class", "lines");
    this.layer.root.append(this.lines);
    this.missingList = new MissingList(layer, me, handlers);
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
        await Promise.all(this.spots().map(locate));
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
        const placement = spot.element && placeTarget(spot.element, spot.target);
        if (placement) spot.status = placement.status;
        spot.missingSince = isMissing(spot) ? (spot.missingSince ?? performance.now()) : null;
        spot.node.hidden = placement?.status !== "visible";
        if (placement?.status !== "visible") continue;
        const { point } = placement;
        spot.balloon.hidden = points.length > 0;
        spot.node.style.left = `${point.x}px`;
        spot.node.style.top = `${point.y}px`;
        spot.node.classList.toggle("below", point.y < 88);
        spot.node.classList.toggle("leftward", point.x > innerWidth - 250);
        const previous = points.at(-1);
        if (previous) lines.push(drawLine(previous, point));
        points.push(point);
      }
      const summary = summarize(bubble);
      const tags = tagsOf(bubble);
      for (const spot of bubble.spots) {
        if (spot.meta.textContent !== summary) spot.meta.textContent = summary;
        if (spot.tags.dataset.key === tags.join()) continue;
        spot.tags.dataset.key = tags.join();
        spot.tags.replaceChildren(...tags.map((tag) => h("span", { className: "tag" }, tag)));
      }
    }
    this.lines.replaceChildren(...lines);
    this.missingList.update(this.bubbles.flatMap(toMissingItem));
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
      const tags = h("span", { className: "tags" });
      const excerpt = h("span", { className: "excerpt" }, annotation.comment);
      const balloon = h("span", { className: "balloon" }, meta, excerpt, tags);
      const node = h(
        "button",
        { type: "button", className: numbered ? "bubble numbered" : "bubble", hidden: true },
        h("span", { className: "dot" }, numbered && String(i + 1)),
        balloon,
      );
      node.ariaLabel = `${numbered ? `${i + 1}番の対象: ` : ""}${annotation.comment}`;
      const spot: Spot = {
        target,
        element: null,
        status: "notFound",
        changes: [],
        missingSince: null,
        node,
        balloon,
        meta,
        tags,
      };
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
    const field = (title: string, text: string | null | undefined) =>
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
      field("指摘したあとの変更", describeChanges(bubble)),
      field("画面の幅", widthGapOf(annotation)),
      problem,
      actions,
    );
    close.addEventListener("click", () => this.closeDetail());

    if (canModify(bubble.author, this.me)) {
      const edit = h("button", { type: "button" }, "直す");
      edit.addEventListener("click", () => {
        const { left, top } = spot.node.getBoundingClientRect();
        this.closeDetail();
        this.handlers.onEdit(toLocated(bubble), { x: left, y: top });
      });
      actions.prepend(confirmButton("消す", () => this.handlers.onDelete(annotation), problem), edit);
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

async function locate(spot: Spot): Promise<void> {
  const result = await resolveTarget(spot.target, document, hash);
  if (result.status !== "found") {
    spot.element = null;
    spot.status = result.status;
    spot.changes = [];
    return;
  }
  const { width, height } = result.element.getBoundingClientRect();
  const { viewport, os } = currentEnvironment();
  // 閉じているメニューの中では大きさが0になるので、変わったかどうかは開いてから調べる
  spot.changes =
    width > 0 && height > 0
      ? await detectChanges(
          result.element,
          spot.target,
          { size: { width, height }, viewportWidth: viewport.width, os },
          hash,
        )
      : [];
  spot.element = result.element;
}

function isMissing({ status }: Spot): boolean {
  return status === "hidden" || status === "ambiguous" || status === "notFound";
}

function toLocated({ author, annotation, spots }: Bubble): Located {
  return {
    author,
    annotation,
    elements: spots.map(({ element }) => element),
    missing: spots.flatMap((spot, i) => (isMissing(spot) ? [i] : [])),
  };
}

function toMissingItem(bubble: Bubble): MissingItem[] {
  const now = performance.now();
  const missing = bubble.spots.filter(
    ({ missingSince }) => missingSince !== null && now - missingSince >= MISSING_DELAY,
  );
  if (missing.length === 0) return [];
  const total = bubble.spots.length;
  const scope = total > 1 ? `${total}か所のうち${missing.length}か所: ` : "";
  return [
    {
      ...toLocated(bubble),
      reason: scope + describeReason(missing),
      widthGap: widthGapOf(bubble.annotation),
    },
  ];
}

function describeReason(missing: Spot[]): string {
  if (missing.every(({ status }) => status === "hidden")) {
    return "閉じているメニューやポップアップの中にあります。開くと、元の場所に出ます。";
  }
  if (missing.some(({ status }) => status === "ambiguous")) {
    return "似た要素はありますが、同じものか確信が持てません。";
  }
  return "要素が見つかりません。消えたか、まだ開いていないメニューの中にあります。";
}

/** 例: 「下書き・不具合・2か所」。一部しか見つからないときは、それも伝える */
function summarize({ annotation, spots }: Bubble): string {
  const missing = spots.filter(isMissing).length;
  const places = spots.length > 1 ? `・${spots.length}か所` : "";
  const note = spots.length > 1 && missing > 0 ? `（${missing}か所は見つかりません）` : "";
  return `下書き・${KIND_LABELS[annotation.kind]}${places}${note}`;
}

function tagsOf({ annotation, spots }: Bubble): string[] {
  const changed = spots.some(({ changes }) => changes.length > 0);
  const gap = widthGapOf(annotation);
  return [...(changed ? ["変更あり"] : []), ...(gap ? [gap] : [])];
}

function widthGapOf({ viewport }: Annotation): string | null {
  return describeWidthGap(viewport.width, innerWidth);
}

/** 例: 「1番: 文字、大きさ」 */
function describeChanges({ spots }: Bubble): string | null {
  const lines = spots.flatMap(({ changes }, i) => {
    if (changes.length === 0) return [];
    const names = changes.map((change) => CHANGE_LABELS[change]).join("、");
    return [spots.length > 1 ? `${i + 1}番: ${names}` : names];
  });
  return lines.join("\n") || null;
}

function drawLine(from: Point, to: Point): SVGLineElement {
  const line = document.createElementNS(SVG, "line");
  const ends = { x1: from.x, y1: from.y, x2: to.x, y2: to.y };
  for (const [name, value] of Object.entries(ends)) line.setAttribute(name, String(value));
  return line;
}
