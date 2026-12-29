import { TOGGLE_DISPLAY } from "../messages";

/** 右クリックのメニューを、使う人が許可したサイトだけに出す（F-45） */
export async function syncMenu(sites: string[]): Promise<void> {
  await chrome.contextMenus.removeAll();
  if (sites.length === 0) return;
  chrome.contextMenus.create({
    id: "toggle-display",
    title: "BugBarkの表示をON/OFF",
    contexts: ["all"],
    documentUrlPatterns: sites,
  });
}

export function listenMenu(): void {
  chrome.contextMenus.onClicked.addListener((_info, tab) => {
    if (tab?.id === undefined) return;
    // BugBarkが動いていないページでは、何もしない
    chrome.tabs.sendMessage(tab.id, { type: TOGGLE_DISPLAY }).catch(() => undefined);
  });
}
