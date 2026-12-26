const SCRIPT_ID = "bugbark";
const FILES = ["content.js"];

async function allowedSites(): Promise<string[]> {
  return (await chrome.permissions.getAll()).origins ?? [];
}

let queue: Promise<unknown> = Promise.resolve();

/** 使う人が許可したサイトだけで吹き出しが動くように、登録を合わせる */
export function syncSites(): Promise<void> {
  const run = queue.then(async () => {
    const matches = await allowedSites();
    const registered = await chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] });
    if (matches.length === 0) {
      if (registered.length > 0) await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] });
      return;
    }
    const script = { id: SCRIPT_ID, matches, js: FILES, runAt: "document_idle" as const };
    if (registered.length > 0) await chrome.scripting.updateContentScripts([script]);
    else await chrome.scripting.registerContentScripts([script]);
  });
  queue = run.catch(() => undefined);
  return run;
}

/** すでに開いているページでも、読み込み直さずに使えるようにする */
export async function startOnOpenTabs(sites?: string[]): Promise<void> {
  const url = sites ?? (await allowedSites());
  if (url.length === 0) return;
  const tabs = await chrome.tabs.query({ url });
  await Promise.allSettled(
    tabs.map((tab) => chrome.scripting.executeScript({ target: { tabId: tab.id! }, files: FILES })),
  );
}
