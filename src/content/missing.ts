import { KIND_LABELS } from "../core/annotation";
import { canModify } from "../core/permission";
import { confirmButton } from "../ui/confirm";
import { h } from "../ui/dom";
import type { Handlers, Located } from "./actions";
import type { Layer } from "./layer";

export interface MissingItem extends Located {
  reason: string;
  widthGap: string | null;
}

/** 「この画面では見つからない指摘」の一覧（F-26）。自動では消さず、どうするかは人が選ぶ */
export class MissingList {
  private readonly toggle = h("button", { type: "button", className: "missing-toggle", hidden: true });
  private readonly list = h("ul");
  private readonly panel: HTMLElement;
  private shown = "";

  constructor(
    layer: Layer,
    private readonly me: string,
    private readonly handlers: Handlers,
  ) {
    const close = h("button", { type: "button" }, "閉じる");
    this.panel = h(
      "section",
      { className: "card missing", hidden: true },
      h("div", { className: "missing-head" }, h("strong", {}, "この画面では見つからない指摘"), close),
      this.list,
    );
    this.toggle.addEventListener("click", () => this.open(this.panel.hidden === true));
    close.addEventListener("click", () => this.open(false));
    layer.root.append(this.panel, this.toggle);
  }

  update(items: MissingItem[]): void {
    // 消すかどうかを確かめている途中で作り直さないよう、中身が変わったときだけ描く
    const key = JSON.stringify(
      items.map(({ annotation, missing, reason, widthGap }) => [
        annotation.id,
        annotation.updatedAt,
        missing,
        reason,
        widthGap,
      ]),
    );
    if (key === this.shown) return;
    this.shown = key;
    this.toggle.textContent = `見つからない指摘 ${items.length}件`;
    this.toggle.hidden = items.length === 0;
    if (items.length === 0) this.open(false);
    this.list.replaceChildren(...items.map((item) => this.createItem(item)));
  }

  private open(open: boolean): void {
    this.panel.hidden = !open;
    this.toggle.ariaExpanded = String(open);
  }

  private createItem(item: MissingItem): HTMLElement {
    const { annotation, author, reason, widthGap } = item;
    const problem = h("p", { className: "problem", hidden: true });
    const actions = h("div", { className: "actions" });
    if (canModify(author, this.me)) {
      const repaste = h("button", { type: "button" }, "貼り直す");
      const edit = h("button", { type: "button" }, "直す");
      repaste.addEventListener("click", () => {
        this.open(false);
        this.handlers.onRepaste(item);
      });
      edit.addEventListener("click", () => {
        const { left, top } = this.toggle.getBoundingClientRect();
        this.open(false);
        this.handlers.onEdit(item, { x: left, y: top });
      });
      actions.append(confirmButton("消す", () => this.handlers.onDelete(annotation), problem), edit, repaste);
    }
    return h(
      "li",
      {},
      h("div", { className: "meta" }, `下書き・${KIND_LABELS[annotation.kind]}`),
      h("p", { className: "comment" }, annotation.comment),
      widthGap !== null && h("span", { className: "tag" }, widthGap),
      h("p", { className: "reason" }, reason),
      problem,
      actions,
    );
  }
}
