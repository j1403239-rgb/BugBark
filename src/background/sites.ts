import { BOARD_CHANGED } from "../messages";
import { syncMenu } from "./menu";

const SCRIPT_ID = "bugbark";
const FILES = ["content.js"];

async function allowedSites(): Promise<string[]> {
  return (await chrome.permissions.getAll()).origins ?? [];
}

let queue: Promise<unknown> = Promise.resolve();

/** 使う人が許可したサイトだけで吹き出しとメニューが出るように、登録を合わせる */
export function syncSites(): Promise<void> {
  const run = queue.then(async () => {
    const matches = await allowedSites();
    await syncMenu(matches);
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

async function openTabs(url: string[]): Promise<number[]> {
  if (url.length === 0) return [];
  return (await chrome.tabs.query({ url })).flatMap(({ id }) => id ?? []);
}

/** すでに開いているページでも、読み込み直さずに使えるようにする */
export async function startOnOpenTabs(sites?: string[]): Promise<void> {
  const tabs = await openTabs(sites ?? (await allowedSites()));
  await Promise.allSettled(
    tabs.map((tabId) => chrome.scripting.executeScript({ target: { tabId }, files: FILES })),
  );
}

/**
 * Chromeを閉じている間に版が変わると、登録は消えるのに、onInstalled も onStartup も届かない。
 * 吹き出しが黙って出なくならないよう、background が動き出すたびに確かめて戻す。
 */
export async function restoreSites(): Promise<void> {
  const registered = await chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] });
  if (registered.length > 0) return;
  await syncSites();
  await startOnOpenTabs();
}

/** 開いているページに、指摘が変わったことを知らせる。中身は、ページ側が自分の分だけを取りに来る */
export async function notifyPages(): Promise<void> {
  const tabs = await openTabs(await allowedSites());
  await Promise.allSettled(tabs.map((tabId) => chrome.tabs.sendMessage(tabId, { type: BOARD_CHANGED })));
}
