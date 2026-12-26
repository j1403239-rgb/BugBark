import { describeTarget } from "../core/fingerprint";
import { isSamePage, toPageRef } from "../core/page";
import { referenceBox, toRatio } from "../core/position";
import { START_PICKING } from "../messages";
import { hash, isConnected, send } from "./api";
import { browserName } from "./browser";
import { Bubbles } from "./bubbles";
import { Form } from "./form";
import { Layer } from "./layer";
import { Picker } from "./picker";

const RESOLVE_INTERVAL = 400;
const WATCH_INTERVAL = 500;

const state = globalThis as { __bugbarkStarted?: boolean };
if (!state.__bugbarkStarted) {
  state.__bugbarkStarted = true;
  start().catch((error: unknown) => console.warn("BugBark:", error));
}

async function start(): Promise<void> {
  // 合図を取りこぼさないよう、準備が終わる前から受け付ける
  let openPicker: () => void = () => {};
  const ready = new Promise<void>((resolve) => {
    chrome.runtime.onMessage.addListener((message: { type?: string }, sender, sendResponse) => {
      if (sender.id !== chrome.runtime.id || message.type !== START_PICKING) return false;
      ready.then(() => openPicker());
      sendResponse({ ok: true });
      return false;
    });
    setup().then((pick) => {
      openPicker = pick;
      resolve();
    }, (error: unknown) => console.warn("BugBark:", error));
  });
  await ready;
}

async function setup(): Promise<() => void> {
  const session = await send("getSession", {});
  const currentPage = () => toPageRef(location.href, session.pageKeys);
  let page = currentPage();

  const layer = new Layer();
  const picker = new Picker(layer);
  const form = new Form(layer);
  const bubbles = new Bubbles(layer, session.me, {
    onEdit: (annotation, { x, y }) =>
      form.open({
        x,
        y,
        initial: annotation,
        onSave: async (input) => {
          await send("updateDraft", { id: annotation.id, input });
          await load();
        },
      }),
    onDelete: async (annotation) => {
      await send("deleteDraft", { id: annotation.id });
      await load();
    },
  });

  async function load(): Promise<void> {
    const requested = page;
    const drafts = await send("listDrafts", { page: requested });
    if (requested === page) await bubbles.show(drafts);
  }

  function pick(): void {
    form.close();
    bubbles.closeDetail();
    picker.start((element, x, y) => {
      // 入力中にページが変わってもよいように、選んだ瞬間の状態を記録する
      const rect = element.getBoundingClientRect();
      const offset = toRatio(referenceBox(element), { x, y });
      const target = describeTarget(element, offset, { width: rect.width, height: rect.height }, hash);
      target.catch(() => {});
      const context = {
        page: currentPage(),
        viewport: { width: innerWidth, height: innerHeight },
        browser: browserName(navigator.userAgent),
      };
      layer.outline(element);
      form.open({
        x,
        y,
        onClose: () => layer.outline(null),
        onSave: async (input) => {
          await send("createDraft", { input, context: { ...context, target: await target } });
          await load();
        },
      });
    });
  }

  watchPage({
    onMove: () => {
      bubbles.reposition();
      layer.updateOutline();
    },
    onChange: () => bubbles.resolve(),
    onTick: async () => {
      layer.attach();
      const next = currentPage();
      if (isSamePage(next, page)) return;
      page = next;
      picker.stop();
      await load();
    },
  });

  await load();
  return pick;
}

/** スクロール、中身の変化、読み込みを伴わないページの切り替えを見張る */
function watchPage(handlers: {
  onMove: () => void;
  onChange: () => Promise<void>;
  onTick: () => Promise<void>;
}): void {
  const report = (error: unknown) => {
    if (isConnected()) console.warn("BugBark:", error);
  };
  let frame = 0;
  let timer = 0;
  const move = () => {
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      handlers.onMove();
    });
  };
  const change = () => {
    move();
    timer ||= window.setTimeout(() => {
      timer = 0;
      if (isConnected()) handlers.onChange().catch(report);
    }, RESOLVE_INTERVAL);
  };

  window.addEventListener("scroll", move, { capture: true, passive: true });
  window.addEventListener("resize", move);
  window.addEventListener("load", change, { capture: true });
  const observer = new MutationObserver(change);
  observer.observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  const interval = window.setInterval(() => {
    if (!isConnected()) {
      observer.disconnect();
      window.clearInterval(interval);
      return;
    }
    if (document.hidden) return;
    // アニメーションなど、通知の来ない動きにも追いつく
    move();
    handlers.onTick().catch(report);
  }, WATCH_INTERVAL);
}
