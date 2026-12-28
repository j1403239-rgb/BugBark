import { findInputProblem, KIND_LABELS, KINDS } from "../core/annotation";
import { placeForm } from "../core/balloon";
import { isEqual } from "../core/equal";
import { type Box, pointBox } from "../core/position";
import type { AnnotationInput, Kind } from "../core/types";
import { h } from "../ui/dom";
import { type Layer, placeAt, screenSize, sizeOf } from "./layer";

interface FormOptions {
  /** 指した場所。入力欄は、ここを隠さないように置く */
  at: Box;
  initial?: AnnotationInput;
  saveLabel: string;
  onAddTarget: () => void;
  onSave: (input: AnnotationInput) => Promise<void>;
  onClose?: () => void;
}

/** 指摘の入力欄。必須は「種類」と「コメント」だけ（F-02） */
export class Form {
  private closeCurrent: (() => void) | null = null;
  private card: HTMLFormElement | null = null;
  private targetList = h("div");
  private problem = h("p");
  private place: Box = pointBox({ x: 0, y: 0 });

  constructor(private readonly layer: Layer) {}

  get isOpen(): boolean {
    return this.closeCurrent !== null;
  }

  close(): void {
    this.closeCurrent?.();
    this.closeCurrent = null;
    this.card = null;
  }

  /** 要素を選び足す間は、書きかけの内容を残したまま隠す */
  hide(): void {
    if (this.card) this.card.hidden = true;
  }

  reveal(at = this.place): void {
    if (!this.card) return;
    this.place = at;
    this.card.hidden = false;
    this.arrange();
  }

  showProblem(text: string): void {
    this.problem.textContent = text;
    this.problem.hidden = false;
    this.arrange();
  }

  /** 選んだ場所の番号を並べる。found は、今のページで見つかっているかどうか */
  showTargets(
    targets: { found: boolean }[],
    { onReplace, onRemove }: Record<"onReplace" | "onRemove", (index: number) => void>,
  ): void {
    this.targetList.replaceChildren(
      ...targets.map(({ found }, i) => {
        const label = found ? `${i + 1}` : `${i + 1}（見つかりません）`;
        const replace = h("button", { type: "button", className: "replace" }, "選び直す");
        replace.ariaLabel = `${i + 1}番の場所を選び直す`;
        replace.addEventListener("click", () => onReplace(i));
        const remove = h("button", { type: "button", className: "remove" }, "×");
        remove.ariaLabel = remove.title = `${i + 1}番の場所を外す`;
        remove.addEventListener("click", () => onRemove(i));
        return h("span", { className: "target" }, label, replace, targets.length > 1 && remove);
      }),
    );
    this.arrange();
  }

  private arrange(): void {
    if (!this.card || this.card.hidden) return;
    placeAt(this.card, placeForm(sizeOf(this.card), this.place, screenSize()));
  }

  open({ at, initial, saveLabel, onAddTarget, onSave, onClose }: FormOptions): void {
    this.close();
    this.place = at;
    const radios = KINDS.map((kind) =>
      h("input", { type: "radio", name: "kind", value: kind, checked: initial?.kind === kind }),
    );
    const comment = h("textarea", { rows: 3, value: initial?.comment ?? "" });
    const steps = h("textarea", { rows: 2, value: initial?.steps ?? "" });
    const expected = h("textarea", { rows: 2, value: initial?.expected ?? "" });
    const bugFields = h(
      "div",
      { className: "bug-fields" },
      h("label", {}, h("span", {}, "操作手順（任意）"), steps),
      h("label", {}, h("span", {}, "期待する動き（任意）"), expected),
    );
    const problem = h("p", { className: "problem", hidden: true });
    problem.setAttribute("role", "alert");
    this.problem = problem;
    this.targetList = h("div", { className: "targets" });
    const add = h("button", { type: "button", className: "add" }, "＋ 場所を追加");
    add.addEventListener("click", onAddTarget);
    const save = h("button", { type: "submit", className: "primary" }, saveLabel);
    const cancel = h("button", { type: "button" }, "やめる");

    const card = h(
      "form",
      { className: "card form", noValidate: true },
      h("div", { className: "target-row" }, h("span", {}, "対象"), this.targetList, add),
      h(
        "fieldset",
        {},
        h("legend", {}, "種類"),
        h(
          "div",
          { className: "kinds" },
          ...radios.map((radio) => h("label", {}, radio, h("span", {}, KIND_LABELS[radio.value as Kind]))),
        ),
      ),
      h("label", {}, h("span", {}, "コメント"), comment),
      bugFields,
      problem,
      h("div", { className: "actions" }, cancel, save),
    );

    const selected = () => radios.find((radio) => radio.checked)?.value as Kind | undefined;
    const refresh = () => {
      bugFields.hidden = selected() !== "bug";
      this.arrange();
    };

    // 角をつかんで広げたら、離したときに、画面からはみ出さず指した場所も隠さない位置に置き直す
    card.addEventListener("pointerdown", () => {
      const before = sizeOf(card);
      const settle = () => {
        if (!isEqual(sizeOf(card), before)) this.arrange();
      };
      window.addEventListener("pointerup", settle, { capture: true, once: true });
    });
    for (const radio of radios) radio.addEventListener("change", refresh);
    // 直し始めたら、前のエラーは消す
    card.addEventListener("input", () => {
      problem.hidden = true;
    });
    cancel.addEventListener("click", () => this.close());
    card.addEventListener("submit", async (event) => {
      event.preventDefault();
      const kind = selected();
      const input = { kind, comment: comment.value, steps: steps.value, expected: expected.value };
      const missing = findInputProblem(input);
      if (missing || !kind) return this.showProblem(missing ?? "");
      save.disabled = true;
      try {
        await onSave({ ...input, kind });
        if (card.isConnected) this.close();
      } catch (error) {
        this.showProblem(error instanceof Error ? error.message : "保存できませんでした。");
        save.disabled = false;
      }
    });

    this.closeCurrent = () => {
      card.remove();
      onClose?.();
    };
    this.card = card;
    this.layer.root.append(card);
    refresh();
    (initial ? comment : radios[0])?.focus();
  }
}
