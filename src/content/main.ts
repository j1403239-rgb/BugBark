import { isConnected, send } from "../client";
import { describeTarget } from "../core/fingerprint";
import { isSamePage, toPageRef } from "../core/page";
import { type Point, referenceBox, toRatio } from "../core/position";
import type { AnnotationInput, PageRef, Target } from "../core/types";
import { START_PICKING } from "../messages";
import { hash } from "./api";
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
  let addTarget: (() => void) | null = null;
  const bubbles = new Bubbles(layer, session.me, {
    onEdit: (annotation, elements, at) =>
      openForm({
        at,
        page: annotation.page,
        initial: annotation,
        selected: annotation.targets.map((target, i) => ({
          target: Promise.resolve(target),
          element: elements[i] ?? null,
        })),
        save: (input, targets) => send("updateDraft", { id: annotation.id, input, targets }),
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
    // 入力中にもう一度「指摘を貼る」を押したら、書きかけを捨てずに要素を足す
    if (form.isOpen) {
      if (!picker.isActive) addTarget?.();
      return;
    }
    bubbles.closeDetail();
    picker.start({
      guide: "指摘したい場所をクリックしてください（Escでやめる）",
      onPick: (element, x, y) => {
        // 入力中にページが変わってもよいように、選んだ瞬間の状態を記録する
        const context = {
          page: currentPage(),
          viewport: { width: innerWidth, height: innerHeight },
          browser: browserName(navigator.userAgent),
        };
        openForm({
          at: { x, y },
          page: context.page,
          selected: [select(element, x, y)],
          save: (input, targets) => send("createDraft", { input, context: { ...context, targets } }),
        });
      },
    });
  }

  function openForm({ at, page: formPage, initial, selected, save }: FormSession): void {
    form.close();
    const refresh = () => {
      layer.outline(selected.map(({ element }) => element));
      form.showTargets(
        selected.map(({ element }) => ({ found: element !== null })),
        (index) => {
          selected.splice(index, 1);
          refresh();
        },
      );
    };
    const canAdd = () => {
      if (isSamePage(currentPage(), formPage)) return true;
      form.showProblem("別のページに移ったため、要素を追加できません。元のページに戻ってください。");
      return false;
    };
    addTarget = () => {
      if (!canAdd()) return;
      form.hide();
      picker.start({
        guide: "一緒に指摘したい場所をクリックしてください（Escで入力に戻る）",
        onPick: (element, x, y) => {
          form.reveal({ x, y });
          if (!canAdd()) return;
          selected.push(select(element, x, y));
          refresh();
        },
        onCancel: () => form.reveal(),
      });
    };
    form.open({
      ...at,
      initial,
      onAddTarget: addTarget,
      onClose: () => {
        addTarget = null;
        layer.outline([]);
      },
      onSave: async (input) => {
        await save(input, await Promise.all(selected.map(({ target }) => target)));
        await load();
      },
    });
    refresh();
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

/** 選んだ要素と、その手がかり（計算が終わるのを待たずに入力を始められるようにする） */
interface Selection {
  target: Promise<Target>;
  element: Element | null;
}

interface FormSession {
  at: Point;
  page: PageRef;
  initial?: AnnotationInput;
  selected: Selection[];
  save: (input: AnnotationInput, targets: Target[]) => Promise<unknown>;
}

function select(element: Element, x: number, y: number): Selection {
  const { width, height } = element.getBoundingClientRect();
  const offset = toRatio(referenceBox(element), { x, y });
  const target = describeTarget(element, offset, { width, height }, hash);
  target.catch(() => {});
  return { target, element };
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
