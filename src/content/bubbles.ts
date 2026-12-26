import { KIND_LABELS } from "../core/annotation";
import { connect, placeBalloon, placeDetail } from "../core/balloon";
import { currentEnvironment } from "../core/browser";
import { type Change, CHANGE_LABELS, detectChanges } from "../core/changes";
import { canModify } from "../core/permission";
import { type Box, centerOf } from "../core/position";
import { resolveTarget } from "../core/resolve";
import type { Annotation, DraftFile, Resolution, Target } from "../core/types";
import { describeWidthGap } from "../core/width";
import { confirmButton } from "../ui/confirm";
import { h } from "../ui/dom";
import type { Handlers, Located } from "./actions";
import { hash } from "./api";
import { makeDraggable } from "./drag";
import { type Layer, moveTo, placeAt, screenSize, sizeOf } from "./layer";
import { type MissingItem, MissingList } from "./missing";
import { type Placement, placeTarget } from "./placement";

const SVG = "http://www.w3.org/2000/svg";

/** 読み込み中の一瞬だけ見つからないものを、一覧に出さないための待ち時間 */
const MISSING_DELAY = 1000;

type Status = Placement["status"] | Exclude<Resolution["status"], "found">;

/** 指した場所1つ分の印。囲んだ範囲なら点線の枠、1点なら丸 */
interface Spot {
  target: Target;
  element: Element | null;
  status: Status;
  changes: Change[];
  missingSince: number | null;
  node: HTMLElement;
}

interface Bubble {
  author: string;
  annotation: Annotation;
  spots: Spot[];
  /** 文字の入った吹き出し。見えている最初の印から線を伸ばしてつなぐ */
  balloon: HTMLButtonElement;
  meta: HTMLElement;
  tags: HTMLElement;
  /** 今の表示。印が1つも見えていなければ null */
  view: { mark: Box; balloon: Box } | null;
}

interface Detail {
  bubble: Bubble;
  card: HTMLElement;
  /** 自分で動かしたあとは、指した場所に重なってもその位置に置く */
  moved: boolean;
}

export class Bubbles {
  private bubbles: Bubble[] = [];
  private detail: Detail | null = null;
  private resolving = false;
  private resolveAgain = false;
  /** 印と吹き出しをつなぐ線と、同じ指摘の印どうしをつなぐ線 */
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
    for (const { balloon, spots } of this.bubbles) {
      balloon.remove();
      for (const { node } of spots) node.remove();
    }
    this.bubbles = annotations.map((annotation) => this.create(author, annotation));
    this.lines.after(
      ...this.spots().map(({ node }) => node),
      ...this.bubbles.map(({ balloon }) => balloon),
    );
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

  /** 位置を調べる処理と、画面を書き換える処理を分けて、何度もページの配置を計算させない */
  reposition(): void {
    const placements = this.bubbles.map(({ spots }) =>
      spots.map(({ element, target }) => element && placeTarget(element, target)),
    );
    const visible = this.bubbles.map((bubble, i) => {
      const found = bubble.spots.flatMap((spot, j) => {
        const placement = placements[i]![j];
        if (placement) spot.status = placement.status;
        spot.missingSince = isMissing(spot) ? (spot.missingSince ?? performance.now()) : null;
        spot.node.hidden = placement?.status !== "visible";
        if (placement?.status !== "visible") return [];
        moveTo(spot.node, placement.shown);
        return [placement];
      });
      updateText(bubble);
      bubble.balloon.hidden = found.length === 0;
      return found;
    });
    const sizes = this.bubbles.map(({ balloon }) => sizeOf(balloon));

    const lines: SVGLineElement[] = [];
    this.bubbles.forEach((bubble, i) => {
      const [first, ...others] = visible[i]!;
      if (!first) {
        bubble.view = null;
        return;
      }
      const { mark, shown } = first;
      const balloon = placeBalloon(sizes[i]!, mark, bubble.annotation.balloon, screenSize());
      bubble.view = { mark, balloon };
      placeAt(bubble.balloon, balloon);
      let previous = shown;
      for (const other of others) {
        lines.push(...drawLine("link", previous, other.shown));
        previous = other.shown;
      }
      const opened = this.detail?.bubble === bubble ? this.placeDetail(this.detail) : null;
      lines.push(...drawLine("leader", shown, opened ?? balloon));
    });
    this.lines.replaceChildren(...lines);
    this.missingList.update(this.bubbles.flatMap(toMissingItem));
    if (this.detail && !this.detail.bubble.view) this.closeDetail();
  }

  closeDetail(): void {
    if (!this.detail) return;
    this.detail.card.remove();
    this.detail.bubble.balloon.classList.remove("opened");
    this.detail = null;
    this.layer.outline([]);
    this.reposition();
  }

  private spots(): Spot[] {
    return this.bubbles.flatMap((bubble) => bubble.spots);
  }

  private create(author: string, annotation: Annotation): Bubble {
    const { targets, comment } = annotation;
    const numbered = targets.length > 1;
    const meta = h("span", { className: "meta" });
    const tags = h("span", { className: "tags" });
    const excerpt = h("span", { className: "excerpt" }, comment);
    const balloon = h("button", { type: "button", className: "balloon", hidden: true }, meta, excerpt, tags);
    const bubble: Bubble = { author, annotation, spots: [], balloon, meta, tags, view: null };
    const toggle = () => {
      const wasOpen = this.detail?.bubble === bubble;
      this.closeDetail();
      if (!wasOpen) this.openDetail(bubble);
    };
    balloon.addEventListener("click", toggle);
    this.makeMovable(balloon, bubble);
    bubble.spots = targets.map((target, i) => {
      const dot = h("button", { type: "button", className: "dot" }, numbered && String(i + 1));
      dot.ariaLabel = `${numbered ? `${i + 1}番の対象: ` : ""}${comment}`;
      dot.addEventListener("click", toggle);
      const node = h(
        "div",
        { className: `bubble${numbered ? " numbered" : ""}${target.area ? " area" : ""}`, hidden: true },
        // 囲みは枠で場所が分かるので、番号が要るときだけ丸を付ける
        (numbered || !target.area) && dot,
      );
      return { target, element: null, status: "notFound", changes: [], missingSince: null, node };
    });
    return bubble;
  }

  /** 吹き出しだけを動かす。指している場所は変わらない */
  private makeMovable(handle: HTMLElement, bubble: Bubble): void {
    let from: Box | null = null;
    let before = bubble.annotation;
    makeDraggable(handle, {
      onStart: () => {
        before = bubble.annotation;
        const { detail } = this;
        from = detail?.bubble === bubble ? detail.card.getBoundingClientRect() : (bubble.view?.balloon ?? null);
        if (detail?.bubble === bubble) detail.moved = true;
      },
      onMove: (by) => {
        if (!from || !bubble.view) return;
        const center = centerOf(bubble.view.mark);
        const balloon = { x: from.left + by.x - center.x, y: from.top + by.y - center.y };
        bubble.annotation = { ...bubble.annotation, balloon };
        this.reposition();
      },
      onDrop: () => {
        const { balloon } = bubble.annotation;
        if (!balloon || bubble.annotation === before) return;
        this.handlers.onMoveBalloon(bubble.annotation, balloon).catch((error: unknown) => {
          bubble.annotation = before;
          this.reposition();
          this.layer.notify(error instanceof Error ? error.message : "位置を保存できませんでした。");
        });
      },
    });
  }

  private openDetail(bubble: Bubble): void {
    const { annotation } = bubble;
    const field = (title: string, text: string | null | undefined) =>
      text ? h("div", { className: "field" }, h("strong", {}, title), h("p", {}, text)) : null;
    const problem = h("p", { className: "problem", hidden: true });
    const close = h("button", { type: "button" }, "閉じる");
    const actions = h("div", { className: "actions" }, close);
    const handle = h("div", { className: "meta handle", title: "つかんで動かせます" }, summarize(bubble));
    const card = h(
      "div",
      { className: "card detail" },
      handle,
      h("p", { className: "comment" }, annotation.comment),
      field("操作手順", annotation.steps),
      field("期待する動き", annotation.expected),
      field("指摘したあとの変更", describeChanges(bubble)),
      field("画面の幅", widthGapOf(annotation)),
      problem,
      actions,
    );
    close.addEventListener("click", () => this.closeDetail());
    this.makeMovable(handle, bubble);

    if (canModify(bubble.author, this.me)) {
      const edit = h("button", { type: "button" }, "直す");
      edit.addEventListener("click", () => {
        const at = bubble.view?.mark ?? card.getBoundingClientRect();
        this.closeDetail();
        this.handlers.onEdit(toLocated(bubble), at);
      });
      actions.prepend(confirmButton("消す", () => this.handlers.onDelete(annotation), problem), edit);
    }

    this.detail = { bubble, card, moved: false };
    bubble.balloon.classList.add("opened");
    this.layer.root.append(card);
    // 囲みは枠が出ているので、1点を指したものだけ要素を囲む
    this.layer.outline(toLocated(bubble).marks.map((mark) => (mark?.area ? null : mark)));
    this.reposition();
  }

  private placeDetail({ bubble, card, moved }: Detail): Box | null {
    if (!bubble.view) return null;
    const { mark, balloon } = bubble.view;
    const size = sizeOf(card);
    const box = moved
      ? placeBalloon(size, mark, bubble.annotation.balloon, screenSize())
      : placeDetail(size, balloon, mark, screenSize());
    placeAt(card, box);
    return box;
  }
}

function updateText(bubble: Bubble): void {
  const summary = summarize(bubble);
  if (bubble.meta.textContent !== summary) bubble.meta.textContent = summary;
  const tags = tagsOf(bubble);
  if (bubble.tags.dataset.key === tags.join()) return;
  bubble.tags.dataset.key = tags.join();
  bubble.tags.replaceChildren(...tags.map((tag) => h("span", { className: "tag" }, tag)));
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
    marks: spots.map(({ element, target }) => element && { element, area: target.area }),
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

/** 重なっているときは、線を引かない */
function drawLine(className: "leader" | "link", from: Box, to: Box): SVGLineElement[] {
  const ends = connect(from, to);
  if (!ends) return [];
  const line = document.createElementNS(SVG, "line");
  const [start, end] = ends;
  const attributes = { class: className, x1: start.x, y1: start.y, x2: end.x, y2: end.y };
  for (const [name, value] of Object.entries(attributes)) line.setAttribute(name, String(value));
  return [line];
}
