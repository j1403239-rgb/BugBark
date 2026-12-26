import { backupFileName, buildBackup, serializeBackup } from "../core/backup";
import { parseConfig } from "../core/config";
import type { Config } from "../core/types";
import type { Reply, RequestMessage } from "../messages";
import {
  createDraft,
  deleteDraft,
  listDrafts,
  LOCAL_USER,
  moveDraftBalloon,
  readDrafts,
  updateDraft,
} from "./drafts";
import { startRelayLink } from "./relay";
import { startOnOpenTabs, syncSites } from "./sites";

// ページ側の処理から保存領域を直接読めないようにする（段階3で、招待コードから作る鍵も置くため）
const storageLocked = chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });

startRelayLink(storageLocked);

let config: Promise<Config> | undefined;

/** 段階3で、中継が持つ config.json に置き換える */
function getConfig(): Promise<Config> {
  config ??= fetch(chrome.runtime.getURL("config.json"))
    .then((response) => response.json())
    .then(parseConfig);
  return config;
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0"));
  return `sha256:${hex.join("")}`;
}

/** 段階3からは、共有済みの指摘を全員分書き出す */
async function exportBackup() {
  const { product } = await getConfig();
  const backup = buildBackup(await readDrafts(), product);
  return {
    fileName: backupFileName(product),
    count: backup.annotations.length,
    text: serializeBackup(backup),
  };
}

async function handle(message: RequestMessage): Promise<unknown> {
  await storageLocked;
  switch (message.type) {
    case "getSession":
      return { me: LOCAL_USER, pageKeys: (await getConfig()).pageKeys };
    case "hash":
      return Promise.all(message.texts.map(sha256));
    case "listDrafts":
      return listDrafts(message.page);
    case "createDraft":
      return createDraft(message.input, message.context, await getConfig());
    case "updateDraft":
      return updateDraft(message.id, message.input, message.targets, message.environment);
    case "moveBalloon":
      return moveDraftBalloon(message.id, message.balloon);
    case "deleteDraft":
      return deleteDraft(message.id);
    case "exportBackup":
      return exportBackup();
  }
}

chrome.runtime.onMessage.addListener((message: RequestMessage, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  handle(message).then(
    (value) => sendResponse({ ok: true, value } satisfies Reply),
    (error: unknown) =>
      sendResponse({
        ok: false,
        error: error instanceof Error ? error.message : "保存できませんでした。",
      } satisfies Reply),
  );
  return true;
});

chrome.runtime.onInstalled.addListener(async () => {
  await syncSites();
  await startOnOpenTabs();
});
chrome.runtime.onStartup.addListener(() => syncSites());
chrome.permissions.onRemoved.addListener(() => syncSites());
chrome.permissions.onAdded.addListener(async ({ origins }) => {
  await syncSites();
  await startOnOpenTabs(origins ?? []);
});
