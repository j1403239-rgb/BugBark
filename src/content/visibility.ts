import { KIND_LABELS } from "../core/annotation";
import { colorOf } from "../core/colors";
import type { Person, Posted } from "../core/types";
import { closeButton } from "../ui/close";
import { h } from "../ui/dom";
import { describeSource, type Handlers } from "./actions";
import { type Layer, setColor } from "./layer";

interface VisibilityHandlers extends Pick<Handlers, "onHidePerson" | "onHide"> {
  onOpen: () => void;
  /** 選んでいる行の指摘。どれも選んでいなければ空 */
  onPoint: (ids: string[]) => void;
}

/** チェックボックス1つと、それで切り替わる指摘 */
interface Row {
  box: HTMLInputElement;
  ids: string[];
}

/**
 * 表示を切り替える一覧（F-07）。人ごと、重なっている場所ごと、1件ずつの3通りで切り替えられる。
 * 開いたまま、下のページを見ながら使えるようにする。
 */
export class VisibilityList {
  private readonly toggle = h("button", { type: "button", className: "corner visibility-toggle", hidden: true });
  private readonly content = h("div");
  private readonly panel: HTMLElement;
  private rows: Row[] = [];
  private items: Posted[] = [];
  private shown = "";
  /** 切り替えを保存している途中の数 */
  private saving = 0;

  constructor(
    private readonly layer: Layer,
    private readonly handlers: VisibilityHandlers,
  ) {
    this.panel = h(
      "section",
      { className: "card visibility", hidden: true },
      closeButton(() => this.open(false)),
      h("strong", {}, "表示する指摘"),
      this.content,
    );
    this.toggle.title = "ページを右クリックして「BugBarkの表示をON/OFF」を選ぶと、このボタンも含めてすべて消せます";
    this.toggle.addEventListener("click", () => this.open(this.panel.hidden === true));
    layer.root.append(this.panel, this.toggle);
  }

  /** groups は、重なっているものどうしをまとめた指摘 */
  update(people: Person[], groups: Posted[][]): void {
    this.items = groups.flat();
    // 選んでいるチェックボックスを見失わないよう、表示のON/OFFのほかが変わったときだけ作り直す
    const key = JSON.stringify([
      people,
      groups.map((group) =>
        group.map(({ annotation, author, stage }) => [annotation.id, annotation.kind, annotation.comment, author, stage]),
      ),
    ]);
    if (key !== this.shown) {
      this.shown = key;
      this.rows = [];
      this.content.replaceChildren(...this.createContent(people, groups));
    }
    // 1件だけなら切り替える必要がない。隠しているときは、戻せるように出す
    this.toggle.hidden = this.items.length < 2 && !this.items.some(({ hidden }) => hidden);
    if (this.toggle.hidden) this.open(false);
    this.showState();
  }

  private showState(): void {
    // 続けて切り替えている間は、前の結果で戻さない
    if (this.saving > 0) return;
    const shown = new Set(this.items.filter(({ hidden }) => !hidden).map(({ annotation }) => annotation.id));
    for (const { box, ids } of this.rows) {
      const count = ids.filter((id) => shown.has(id)).length;
      box.checked = count === ids.length;
      box.indeterminate = count > 0 && count < ids.length;
    }
    this.toggle.textContent = `表示する指摘 ${shown.size}/${this.items.length}`;
  }

  private open(open: boolean): void {
    if (open === !this.panel.hidden) return;
    this.panel.hidden = !open;
    this.toggle.ariaExpanded = String(open);
    if (open) this.handlers.onOpen();
    else this.handlers.onPoint([]);
  }

  private createContent(people: Person[], groups: Posted[][]): HTMLElement[] {
    const persons = people.map((person) => {
      const ids = this.items.filter(({ author }) => author.id === person.id).map(({ annotation }) => annotation.id);
      const run = (hidden: boolean) => this.handlers.onHidePerson(person.id, hidden);
      return h("li", {}, this.createRow(ids, run, person.color, `${person.name}（${ids.length}件）`));
    });
    const places = groups.map((group) => {
      const items = group.map((item) => this.createItem(item));
      if (items.length === 1) return items[0]!;
      const label = this.createIdsRow(group, null, `重なっている場所（${group.length}件）`);
      return h("li", {}, label, h("ul", {}, ...items));
    });
    return [
      ...(persons.length > 0 ? [h("h2", {}, "人ごと"), h("ul", {}, ...persons)] : []),
      h("h2", {}, "場所と吹き出しごと"),
      h("ul", {}, ...places),
    ];
  }

  private createItem(item: Posted): HTMLElement {
    const { annotation, author } = item;
    const meta = h("span", { className: "meta line" }, `${describeSource(item)}・${KIND_LABELS[annotation.kind]}`);
    const comment = h("span", { className: "line" }, annotation.comment);
    return h("li", {}, this.createIdsRow([item], author.color, meta, comment));
  }

  private createIdsRow(items: Posted[], color: number | null, ...label: (Node | string)[]): HTMLElement {
    const ids = items.map(({ annotation }) => annotation.id);
    return this.createRow(ids, (hidden) => this.handlers.onHide(ids, hidden), color, ...label);
  }

  private createRow(
    ids: string[],
    run: (hidden: boolean) => Promise<void>,
    color: number | null,
    ...label: (Node | string)[]
  ): HTMLElement {
    const box = h("input", { type: "checkbox" });
    box.addEventListener("change", async () => {
      this.saving++;
      try {
        await run(!box.checked);
      } catch (error) {
        this.layer.notify(error instanceof Error ? error.message : "切り替えられませんでした。");
      }
      this.saving--;
      this.showState();
    });
    this.rows.push({ box, ids });
    const row = h("label", {}, box, h("span", {}, ...label));
    if (color !== null) setColor(row, colorOf(color));
    for (const type of ["pointerenter", "focusin"]) row.addEventListener(type, () => this.handlers.onPoint(ids));
    for (const type of ["pointerleave", "focusout"]) row.addEventListener(type, () => this.handlers.onPoint([]));
    return row;
  }
}
