import { h } from "./dom";

/** 右上に置く「×」。長い中身をスクロールしても、見える場所に残る */
export function closeButton(run: () => void): HTMLButtonElement {
  const button = h("button", { type: "button", className: "close", title: "閉じる", ariaLabel: "閉じる" }, "×");
  button.addEventListener("click", run);
  return button;
}
