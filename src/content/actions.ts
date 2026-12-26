import type { Annotation } from "../core/types";
import type { Point } from "../core/position";
import { h } from "../ui/dom";

/** 1件の指摘と、その要素が今のページで見つかっているか */
export interface Located {
  author: string;
  annotation: Annotation;
  /** targets と同じ順。見つからないものは null */
  elements: (Element | null)[];
  /** 印を出せない要素の番号（0から） */
  missing: number[];
}

export interface Handlers {
  onEdit: (located: Located, at: Point) => void;
  onDelete: (annotation: Annotation) => Promise<void>;
  onRepaste: (located: Located) => void;
}

/** 間違えて消さないよう、2回押したときだけ消すボタン */
export function deleteButton(run: () => Promise<void>, problem: HTMLElement): HTMLButtonElement {
  const button = h("button", { type: "button", className: "danger" }, "消す");
  let confirmed = false;
  button.addEventListener("click", async () => {
    if (!confirmed) {
      confirmed = true;
      button.textContent = "本当に消す";
      return;
    }
    button.disabled = true;
    try {
      await run();
    } catch (error) {
      problem.textContent = error instanceof Error ? error.message : "消せませんでした。";
      problem.hidden = false;
      button.disabled = false;
    }
  });
  return button;
}
