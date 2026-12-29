import { createAnnotation, moveBalloon, nextTime, updateAnnotation } from "../core/annotation";
import { backupFileName, buildBackup, serializeBackup } from "../core/backup";
import {
  addDraft,
  type Board,
  findMine,
  isOthers,
  listFor,
  moveView,
  peopleOn,
  removeMine,
  replaceMine,
  setHidden,
  setItemsHidden,
} from "../core/board";
import { parseConfig } from "../core/config";
import type { Annotation, Config } from "../core/types";
import type { Reply, RequestMessage } from "../messages";
import { changeBoard, onBoardChange, readBoard } from "./board";
import { listenMenu } from "./menu";
import { share, startRelayLink } from "./relay";
import { notifyPages, restoreSites, startOnOpenTabs, syncSites } from "./sites";

declare const __VERSION__: string;

// ページ側の処理から、中継の鍵やほかのページの指摘を直接読めないようにする
const storageLocked = chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });

startRelayLink(storageLocked);
listenMenu();
onBoardChange(() => notifyPages().catch(console.error));
restoreSites().catch(console.error);

let packaged: Promise<Config> | undefined;

/** 参加しているときは中継が配った設定を、参加するまでは拡張機能に入っている config.json を使う */
async function configOf(board: Board): Promise<Config> {
  packaged ??= fetch(chrome.runtime.getURL("config.json"))
    .then((response) => response.json())
    .then(parseConfig);
  return board.team?.config ?? packaged;
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0"));
  return `sha256:${hex.join("")}`;
}

async function exportBackup() {
  const board = await readBoard();
  const config = await configOf(board);
  const backup = buildBackup(board, config);
  return {
    fileName: backupFileName(config.product),
    count: backup.annotations.length,
    text: serializeBackup(backup),
  };
}

/** 自分の指摘を直す。直した日時は、直す前の日時をもとに決める */
async function editMine(id: string, edit: (current: Annotation, now: string) => Annotation): Promise<Annotation> {
  const board = await changeBoard((current) => {
    const mine = findMine(current, id);
    return replaceMine(current, edit(mine, nextTime(mine.updatedAt, new Date())));
  });
  return findMine(board, id);
}

async function handle(message: RequestMessage, sender: chrome.runtime.MessageSender): Promise<unknown> {
  await storageLocked;
  switch (message.type) {
    case "getVersion":
      return __VERSION__;
    case "getSession": {
      const board = await readBoard();
      return { joined: board.team !== null, config: await configOf(board) };
    }
    case "hash":
      return Promise.all(message.texts.map(sha256));
    case "listAnnotations": {
      // 開いているサイト以外の指摘は、ページ側に渡さない
      if (new URL(sender.url ?? "").origin !== message.page.origin) throw new Error("このページの指摘ではありません。");
      const board = await readBoard();
      const config = await configOf(board);
      return { items: listFor(board, message.page, config), people: peopleOn(board, message.page, config) };
    }
    case "setHidden":
      await changeBoard((board) => setHidden(board, message.personId, message.hidden));
      return null;
    case "setItemsHidden":
      await changeBoard((board) => setItemsHidden(board, message.ids, message.hidden));
      return null;
    case "createDraft": {
      const { defaultBranch, pageKeys } = await configOf(await readBoard());
      const annotation = createAnnotation(message.input, message.context, {
        id: crypto.randomUUID(),
        now: new Date().toISOString(),
        branch: defaultBranch,
        pageKeys,
      });
      await changeBoard((board) => addDraft(board, annotation));
      return annotation;
    }
    case "updateAnnotation": {
      const { id, input, targets, environment } = message;
      return editMine(id, (current, now) => updateAnnotation(current, input, targets, now, environment));
    }
    case "moveBalloon": {
      const { id, balloon } = message;
      if (isOthers(await readBoard(), id)) await changeBoard((board) => moveView(board, id, balloon));
      else await editMine(id, (current, now) => moveBalloon(current, balloon, now));
      return null;
    }
    case "deleteAnnotation":
      await changeBoard((board) => removeMine(board, message.id));
      return null;
    case "shareDraft":
      await share(message.id);
      return null;
    case "exportBackup":
      if (!sender.url?.startsWith(chrome.runtime.getURL(""))) throw new Error("この画面からは書き出せません。");
      return exportBackup();
  }
}

chrome.runtime.onMessage.addListener((message: RequestMessage, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  handle(message, sender).then(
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
