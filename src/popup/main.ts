import { isOutdated, send } from "../client";
import type { Sharing } from "../core/board";
import { colorOf } from "../core/colors";
import { isEqual } from "../core/equal";
import { describeStatus, type RelaySnapshot } from "../core/relay-status";
import { START_PICKING } from "../messages";
import { openRelayPort } from "../relay-port";
import { h } from "../ui/dom";

const main = document.querySelector("main")!;

function show(text: string, action?: { label: string; run: () => Promise<void> }): void {
  const message = h("p", {}, text);
  const button = action && h("button", { type: "button" }, action.label);
  button?.addEventListener("click", () => {
    action?.run().catch((error: unknown) => {
      message.textContent = error instanceof Error ? error.message : "うまくいきませんでした。";
    });
  });
  main.replaceChildren(message, ...(button ? [button] : []));
}

async function startPicking(tabId: number): Promise<void> {
  const message = { type: START_PICKING };
  try {
    await chrome.tabs.sendMessage(tabId, message);
  } catch {
    // 許可した直後など、ページ側の処理がまだ動いていないとき
    await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
    await chrome.tabs.sendMessage(tabId, message);
  }
  window.close();
}

async function render(): Promise<void> {
  if (await isOutdated()) {
    show("BugBarkが新しくなりました。書きかけの指摘があれば、先に保存してから更新してください。", {
      label: "更新する",
      run: async () => chrome.runtime.reload(),
    });
    return;
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = tab?.url ? new URL(tab.url) : null;
  if (!tab?.id || !url || !["http:", "https:"].includes(url.protocol)) {
    show("このページでは使えません。Webページを開いてから押してください。");
    return;
  }
  const tabId = tab.id;
  const origins = [`${url.origin}/*`];
  if (await chrome.permissions.contains({ origins })) {
    show(url.host, { label: "指摘を貼る", run: () => startPicking(tabId) });
    return;
  }
  show(`${url.host} では、まだ使えません。許可すると、このサイトにだけ吹き出しを出せます。`, {
    label: "このサイトで使う",
    run: async () => {
      // 許可の確認でこの画面が閉じることがある。続きは background が行う
      if (await chrome.permissions.request({ origins })) await render();
    },
  });
}

const result = document.querySelector("#export-result")!;

async function downloadBackup(): Promise<void> {
  const { fileName, count, text } = await send("exportBackup", {});
  if (count === 0) {
    result.textContent = "共有済みの指摘が、まだありません。";
    return;
  }
  const href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  h("a", { href, download: fileName }).click();
  result.textContent = `${count}件を ${fileName} に書き出しました。`;
}

document.querySelector("#export")!.addEventListener("click", () => {
  downloadBackup().catch((error: unknown) => {
    result.textContent = error instanceof Error ? error.message : "書き出せませんでした。";
  });
});

document.querySelector("#settings")!.addEventListener("click", () => chrome.runtime.openOptionsPage());

const share = document.querySelector<HTMLButtonElement>("#share")!;
const shareResult = document.querySelector("#share-result")!;
let latest: RelaySnapshot | null = null;
/** 送っている間は null 以外。共有を押したときの下書きの件数 */
let sending: number | null = null;
let shared = 0;
let shownPeople: Sharing["people"] = [];

const relay = openRelayPort((snapshot) => {
  latest = snapshot;
  renderSharing(snapshot);
});

function renderSharing({ status, sharing, problem }: RelaySnapshot): void {
  document.querySelector("#relay")!.textContent = describeStatus(status);
  const { drafts, waiting, people } = sharing;
  const joined = status.state !== "none" && status.state !== "removed";
  document.querySelector<HTMLElement>("#sharing")!.hidden = drafts + waiting + shared === 0 && !problem;
  share.hidden = drafts === 0 && sending === null;
  share.disabled = !joined || sending !== null;
  share.textContent = sending === null ? `下書き${drafts}件を共有する` : "共有しています…";
  shareResult.textContent = describeSharing();

  function describeSharing(): string {
    if (!joined && drafts > 0) return "共有するには、下の「設定とメンバー」で招待コードを入れてください。";
    if (sending !== null) return "";
    if (problem) return problem;
    if (waiting > 0) return `送信待ち${waiting}件。中継につながると、自動で送ります。`;
    return shared > 0 ? `${shared}件を共有しました。` : "";
  }
  renderPeople(people);
}

function renderPeople(people: Sharing["people"]): void {
  document.querySelector<HTMLElement>("#people-box")!.hidden = people.length === 0;
  if (isEqual(people, shownPeople)) return;
  shownPeople = people;
  document.querySelector("#people")!.replaceChildren(
    ...people.map(({ id, name, color, hidden }) => {
      const box = h("input", { type: "checkbox", checked: !hidden });
      box.addEventListener("change", () => relay.setHidden(id, !box.checked).catch(() => {}));
      const mark = h("i");
      mark.style.background = colorOf(color);
      return h("li", {}, h("label", {}, box, mark, name));
    }),
  );
}

share.addEventListener("click", async () => {
  if (!latest) return;
  sending = latest.sharing.drafts;
  renderSharing(latest);
  try {
    await relay.share();
    shared = sending;
  } catch (error) {
    latest = { ...latest, problem: error instanceof Error ? error.message : "共有できませんでした。" };
  }
  sending = null;
  renderSharing(latest);
});

render().catch(() => show("画面を開けませんでした。もう一度押してください。"));
