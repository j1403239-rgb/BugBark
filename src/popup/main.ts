import { send } from "../client";
import { describeStatus } from "../core/relay-status";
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
    result.textContent = "まだ指摘がありません。";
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
openRelayPort(({ status }) => {
  document.querySelector("#relay")!.textContent = describeStatus(status);
});

render().catch(() => show("画面を開けませんでした。もう一度押してください。"));
