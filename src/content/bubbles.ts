import { KIND_LABELS } from "../core/annotation";
import { connect, placeBalloon, placeDetail } from "../core/balloon";
import { currentEnvironment } from "../core/browser";
import { type Change, CHANGE_LABELS, detectChanges } from "../core/changes";
import { colorOf } from "../core/colors";
import { isEqual } from "../core/equal";
import { type Box, centerOf } from "../core/position";
import { resolveTarget } from "../core/resolve";
import { findRanges } from "../core/text";
import { groupOverlapping } from "../core/overlap";
import type { Annotation, Person, Posted, Resolution, Target } from "../core/types";
import { describeWidthGap } from "../core/width";
import { closeButton } from "../ui/close";
import { confirmButton } from "../ui/confirm";
import { h } from "../ui/dom";
import { describeSource, type Handlers, type Located } from "./actions";
import { hash } from "./api";
import { makeDraggable } from "./drag";
import { type Layer, moveTo, placeAt, screenSize, setColor, sizeOf } from "./layer";
import { type MissingItem, MissingList } from "./missing";
import { boxesOf, type Mark, type Placement, placeTarget } from "./placement";
import { VisibilityList } from "./visibility";

const SVG = "http://www.w3.org/2000/svg";

/** 読み込み中の一瞬だけ見つからないものを、一覧に出さないための待ち時間 */
const MISSING_DELAY = 1000;

type Status = Placement["status"] | Exclude<Resolution["status"], "found">;

/** 指した場所1つ分の印。囲んだ範囲なら点線の枠、1点なら丸 */
interface Spot {
  target: Target;
  element: Element | null;
  /** 指した文字。文字を指していないか、見つからなければ空 */
  ranges: Range[];
  status: Status;
  changes: Change[];
  missingSince: number | null;
  node: HTMLElement;
  /** 指した文が折り返して分かれたときの、残りの枠 */
  rest: HTMLElement;
}

interface Bubble {
  /** background から受け取ったままのもの。変わったかどうかを、これで見分ける */
  source: Posted;
  /** 動かしている間は、位置だけが source より先に変わる */
  annotation: Annotation;
  spots: Spot[];
  /** 文字の入った吹き出し。見えている最初の印から線を伸ばしてつなぐ */
  balloon: HTMLElement;
  meta: HTMLElement;
  excerpt: HTMLElement;
  /** 「続きを読む」。コメントが長いときだけ出す */
  more: HTMLElement;
  tags: HTMLElement;
  /** 今の表示。印が1つも見えていなければ null */
  view: { mark: Box; balloon: Box } | null;
  /** つかんで動かしている途中か */
  grabbed: boolean;
  /** 動かした位置を保存している途中の数 */
  saving: number;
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
  /** 吹き出しを、いつもすべての印より手前に出すための入れ物 */
  private readonly marks = h("div");
  private readonly balloons = h("div");
  private readonly missingList: MissingList;
  private readonly visibilityList: VisibilityList;
  private people: Person[] = [];
  /** 一覧で選んでいる指摘。どこの指摘か分かるように、隠していても枠を出す */
  private pointed: string[] = [];

  constructor(
    private readonly layer: Layer,
    private readonly handlers: Handlers,
  ) {
    this.lines.setAttribute("class", "lines");
    this.layer.root.append(this.lines, this.marks, this.balloons);
    this.missingList = new MissingList(layer, handlers);
    this.visibilityList = new VisibilityList(layer, {
      ...handlers,
      onOpen: () => this.updateVisibility(),
      onPoint: (ids) => {
        this.pointed = ids;
        this.reposition();
      },
    });
  }

  /** 読んでいる途中や、動かしている途中か */
  get isBusy(): boolean {
    const isMoving = this.bubbles.some(({ grabbed, saving }) => grabbed || saving > 0);
    return this.detail !== null || isMoving || this.missingList.isOpen;
  }

  /** 変わったものだけを作り直し、ほかの吹き出しをちらつかせない */
  async show(items: Posted[], people: Person[]): Promise<void> {
    this.closeDetail();
    this.people = people;
    const old = this.bubbles;
    this.bubbles = items.map((item) => {
      const previous = old.find(({ annotation }) => annotation.id === item.annotation.id);
      if (previous && isEqual(previous.source, item)) return previous;
      if (previous && isEqual(withoutPosition(previous.source), withoutPosition(item))) {
        // 位置だけなら作り直さない。離してすぐつかみ直しても、手から外れない
        return Object.assign(previous, { source: item, annotation: item.annotation });
      }
      const bubble = this.create(item);
      if (previous) takeOver(bubble, previous);
      this.marks.append(...bubble.spots.map(({ node }) => node));
      this.balloons.append(bubble.balloon);
      return bubble;
    });
    for (const bubble of old) {
      if (this.bubbles.includes(bubble)) continue;
      bubble.balloon.remove();
      for (const { node } of bubble.spots) node.remove();
    }
    this.reposition();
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
        this.updateVisibility();
      }
    } finally {
      this.resolving = false;
    }
  }

  /** 位置を調べる処理と、画面を書き換える処理を分けて、何度もページの配置を計算させない */
  reposition(): void {
    const placements = this.bubbles.map(({ spots }) =>
      spots.map((spot) => {
        const mark = toMark(spot);
        return mark && placeTarget(mark);
      }),
    );
    const visible = this.bubbles.map((bubble, i) => {
      const isHidden = bubble.source.hidden;
      const isPointed = this.pointed.includes(bubble.annotation.id);
      bubble.balloon.classList.toggle("pointed", isPointed);
      const found = bubble.spots.flatMap((spot, j) => {
        const placement = placements[i]![j];
        if (placement) spot.status = placement.status;
        spot.missingSince = isMissing(spot) ? (spot.missingSince ?? performance.now()) : null;
        spot.node.hidden = placement?.status !== "visible" || (isHidden && !isPointed);
        spot.node.classList.toggle("pointed", isPointed);
        if (placement?.status !== "visible") return [];
        moveTo(spot.node, placement.shown);
        spot.rest.hidden = !placement.rest;
        if (placement.rest) moveTo(spot.rest, placement.rest);
        return [placement];
      });
      updateText(bubble);
      bubble.balloon.hidden = isHidden || found.length === 0;
      return isHidden ? [] : found;
    });
    const isLong = this.bubbles.map(({ excerpt }) => excerpt.scrollHeight > excerpt.clientHeight + 1);
    this.bubbles.forEach(({ more }, i) => {
      more.hidden = !isLong[i];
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
        lines.push(...drawLine("link", previous, other.shown, bubble));
        previous = other.shown;
      }
      const opened = this.detail?.bubble === bubble ? this.placeDetail(this.detail) : null;
      lines.push(...drawLine("leader", shown, opened ?? balloon, bubble));
    });
    this.lines.replaceChildren(...lines);
    this.missingList.update(this.bubbles.filter(({ source }) => !source.hidden).flatMap(toMissingItem));
    if (this.detail && !this.detail.bubble.view) this.closeDetail();
  }

  closeDetail(): void {
    if (!this.detail) return;
    this.detail.card.remove();
    // つかんだまま閉じると、離したことが伝わらない
    this.detail.bubble.grabbed = false;
    this.detail.bubble.balloon.classList.remove("opened");
    this.detail = null;
    this.reposition();
  }

  /** 表示を切り替える一覧を、今の並びと重なりに合わせる */
  private updateVisibility(): void {
    const sorted = [...this.bubbles].sort(comparePlace);
    const groups = groupOverlapping(sorted.map(boxesOfBubble));
    this.visibilityList.update(this.people, groups.map((group) => group.map((i) => sorted[i]!.source)));
  }

  private spots(): Spot[] {
    return this.bubbles.flatMap((bubble) => bubble.spots);
  }

  private create(source: Posted): Bubble {
    const { annotation, stage } = source;
    const { targets, comment } = annotation;
    const color = colorOf(source.author.color);
    const numbered = targets.length > 1;
    const meta = h("span", { className: "meta" });
    const tags = h("span", { className: "tags" });
    const excerpt = h("span", { className: "excerpt" }, comment);
    // 「共有する」のほかは全体が1つのボタンなので、どこを押しても全文が開く
    const more = h("span", { className: "more", hidden: true }, "続きを読む");
    const open = h("button", { type: "button", className: "open" }, meta, excerpt, more, tags);
    const className = stage === "draft" ? "balloon draft" : "balloon";
    const balloon = h("div", { className, hidden: true }, open, source.canShare && this.shareButton(annotation));
    setColor(balloon, color);
    const state = { view: null, grabbed: false, saving: 0 };
    const bubble: Bubble = { source, annotation, spots: [], balloon, meta, excerpt, more, tags, ...state };
    const toggle = () => {
      const wasOpen = this.detail?.bubble === bubble;
      this.closeDetail();
      if (!wasOpen) this.openDetail(bubble);
    };
    open.addEventListener("click", toggle);
    this.makeMovable(open, bubble);
    bubble.spots = targets.map((target, i) => {
      const dot = h("button", { type: "button", className: "dot" }, numbered && String(i + 1));
      dot.ariaLabel = `${numbered ? `${i + 1}番の対象: ` : ""}${comment}`;
      dot.addEventListener("click", toggle);
      const rest = h("div", { className: "area", hidden: true });
      const node = h(
        "div",
        { className: `bubble${numbered ? " numbered" : ""}${target.area ? " area" : ""}`, hidden: true },
        // 囲みは枠で場所が分かるので、番号が要るときだけ丸を付ける
        (numbered || !target.area) && dot,
        rest,
      );
      setColor(node, color);
      return { target, element: null, ranges: [], status: "notFound", changes: [], missingSince: null, node, rest };
    });
    return bubble;
  }

  private hideButton({ id }: Annotation): HTMLButtonElement {
    const title = "自分の画面でだけ、この吹き出しを隠します";
    const button = h("button", { type: "button", className: "hide", title }, "隠す");
    button.addEventListener("click", async () => {
      try {
        await this.handlers.onHide([id], true);
        this.layer.notify("隠しました。左下の「表示する指摘」から、また出せます。");
      } catch (error) {
        this.layer.notify(error instanceof Error ? error.message : "隠せませんでした。");
      }
    });
    return button;
  }

  private shareButton(annotation: Annotation): HTMLButtonElement {
    const button = h("button", { type: "button", className: "share" }, "共有する");
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await this.handlers.onShare(annotation);
      } catch (error) {
        this.layer.notify(error instanceof Error ? error.message : "共有できませんでした。");
        button.disabled = false;
      }
    });
    return button;
  }

  /** 吹き出しだけを動かす。指している場所は変わらない */
  private makeMovable(handle: HTMLElement, bubble: Bubble): void {
    let from: Box | null = null;
    let before = bubble.annotation;
    makeDraggable(handle, {
      onStart: () => {
        bubble.grabbed = true;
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
        bubble.grabbed = false;
        const { balloon } = bubble.annotation;
        if (!balloon || bubble.annotation === before) return;
        bubble.saving++;
        this.handlers
          .onMoveBalloon(bubble.annotation, balloon)
          .catch((error: unknown) => {
            bubble.annotation = before;
            this.reposition();
            this.layer.notify(error instanceof Error ? error.message : "位置を保存できませんでした。");
          })
          .finally(() => {
            bubble.saving--;
          });
      },
    });
  }

  private openDetail(bubble: Bubble): void {
    const { annotation, source } = bubble;
    const color = colorOf(source.author.color);
    const field = (title: string, text: string | null | undefined) =>
      text ? h("div", { className: "field" }, h("strong", {}, title), h("p", {}, text)) : null;
    const problem = h("p", { className: "problem", hidden: true });
    const handle = h("div", { className: "meta handle", title: "つかんで動かせます" }, summarize(bubble));
    const card = h(
      "div",
      { className: "card detail" },
      closeButton(() => this.closeDetail()),
      this.hideButton(annotation),
      handle,
      h("p", { className: "comment" }, annotation.comment),
      field("操作手順", annotation.steps),
      field("期待する動き", annotation.expected),
      field("指摘したあとの変更", describeChanges(bubble)),
      field("画面の幅", widthGapOf(annotation)),
      problem,
    );
    this.makeMovable(card, bubble);
    setColor(card, color);

    if (source.mine) {
      const edit = h("button", { type: "button" }, "修正する");
      edit.addEventListener("click", () => {
        const at = bubble.view?.mark ?? card.getBoundingClientRect();
        this.closeDetail();
        this.handlers.onEdit(toLocated(bubble), at);
      });
      const remove = confirmButton("消す", () => this.handlers.onDelete(annotation), problem);
      const share = source.canShare && this.shareButton(annotation);
      card.append(h("div", { className: "actions" }, remove, edit, share));
    }

    this.detail = { bubble, card, moved: false };
    bubble.balloon.classList.add("opened");
    this.layer.root.append(card);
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

/** 吹き出しを動かしただけの違いを、除いて比べるためのもの */
function withoutPosition({ annotation, ...rest }: Posted): Posted {
  return { ...rest, annotation: { ...annotation, balloon: null, updatedAt: "" } };
}

/** 指した場所が前と同じなら、見つけてある要素を引き継ぎ、探し直す間も表示を消さない */
function takeOver(bubble: Bubble, previous: Bubble): void {
  bubble.spots.forEach((spot, i) => {
    const known = previous.spots[i];
    if (!known || !isEqual(known.target, spot.target)) return;
    const { element, ranges, status, changes, missingSince } = known;
    Object.assign(spot, { element, ranges, status, changes, missingSince });
  });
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
    spot.ranges = [];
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
  spot.ranges = spot.target.text ? findRanges(result.element, spot.target.text) : [];
}

/** 吹き出しの付いている場所。閉じたメニューの中など、画面にないときは空 */
function boxesOfBubble({ spots }: Bubble): Box[] {
  const first = spots.find(({ status }) => status === "visible" || status === "offscreen");
  const mark = first && toMark(first);
  return mark ? boxesOf(mark).filter((box) => box !== undefined) : [];
}

/** ページに出てくる順。見つからないものは最後にする */
function comparePlace(a: Bubble, b: Bubble): number {
  const [from, to] = [a, b].map(({ spots }) => spots.find(({ element }) => element)?.element);
  if (!from || !to) return Number(!from) - Number(!to);
  if (from === to) return 0;
  return from.compareDocumentPosition(to) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
}

function toMark({ element, target, ranges }: Spot): Mark | null {
  return element && { element, place: target, ranges };
}

function isMissing({ status }: Spot): boolean {
  return status === "hidden" || status === "ambiguous" || status === "notFound";
}

function toLocated({ source, annotation, spots }: Bubble): Located {
  return {
    ...source,
    annotation,
    marks: spots.map(toMark),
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

/** 例: 「花子・不具合・2か所」。一部しか見つからないときは、それも伝える */
function summarize({ source, annotation, spots }: Bubble): string {
  const missing = spots.filter(isMissing).length;
  const places = spots.length > 1 ? `・${spots.length}か所` : "";
  const note = spots.length > 1 && missing > 0 ? `（${missing}か所は見つかりません）` : "";
  return `${describeSource(source)}・${KIND_LABELS[annotation.kind]}${places}${note}`;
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
function drawLine(className: "leader" | "link", from: Box, to: Box, { source }: Bubble): SVGLineElement[] {
  const ends = connect(from, to);
  if (!ends) return [];
  const line = document.createElementNS(SVG, "line");
  const [start, end] = ends;
  const attributes = { class: className, x1: start.x, y1: start.y, x2: end.x, y2: end.y };
  for (const [name, value] of Object.entries(attributes)) line.setAttribute(name, String(value));
  setColor(line, colorOf(source.author.color));
  return [line];
}
