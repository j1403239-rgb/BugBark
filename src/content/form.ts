import { findInputProblem, KIND_LABELS, KINDS } from "../core/annotation";
import type { AnnotationInput, Kind } from "../core/types";
import { h } from "../ui/dom";
import { type Layer, placeNear } from "./layer";

interface FormOptions {
  x: number;
  y: number;
  initial?: AnnotationInput;
  onSave: (input: AnnotationInput) => Promise<void>;
  onClose?: () => void;
}

/** 指摘の入力欄。必須は「種類」と「コメント」だけ（F-02） */
export class Form {
  private closeCurrent: (() => void) | null = null;

  constructor(private readonly layer: Layer) {}

  get isOpen(): boolean {
    return this.closeCurrent !== null;
  }

  close(): void {
    this.closeCurrent?.();
    this.closeCurrent = null;
  }

  open({ x, y, initial, onSave, onClose }: FormOptions): void {
    this.close();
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
    const save = h("button", { type: "submit", className: "primary" }, "下書きに保存");
    const cancel = h("button", { type: "button" }, "やめる");

    const card = h(
      "form",
      { className: "card form", noValidate: true },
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
      placeNear(card, x, y);
    };
    const showProblem = (text: string) => {
      problem.textContent = text;
      problem.hidden = false;
      refresh();
    };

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
      if (missing || !kind) return showProblem(missing ?? "");
      save.disabled = true;
      try {
        await onSave({ ...input, kind });
        if (card.isConnected) this.close();
      } catch (error) {
        showProblem(error instanceof Error ? error.message : "保存できませんでした。");
        save.disabled = false;
      }
    });

    this.closeCurrent = () => {
      card.remove();
      onClose?.();
    };
    this.layer.root.append(card);
    refresh();
    (initial ? comment : radios[0])?.focus();
  }
}
