import { h } from "./dom";

/** 間違えて押しても進まないよう、2回押したときだけ実行するボタン */
export function confirmButton(
  label: string,
  run: () => Promise<unknown>,
  problem: HTMLElement,
): HTMLButtonElement {
  const button = h("button", { type: "button", className: "danger" }, label);
  let confirmed = false;
  button.addEventListener("click", async () => {
    if (!confirmed) {
      confirmed = true;
      button.textContent = `本当に${label}`;
      return;
    }
    button.disabled = true;
    try {
      await run();
    } catch (error) {
      problem.textContent = error instanceof Error ? error.message : "うまくいきませんでした。";
      problem.hidden = false;
      button.disabled = false;
    }
  });
  return button;
}
