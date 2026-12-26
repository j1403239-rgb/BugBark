import { isConnected, send } from "../client";
import { currentEnvironment } from "../core/browser";
import { HOST_TAG } from "../core/host";
import { isSamePage, toPageRef } from "../core/page";
import type { Box } from "../core/position";
import type { AnnotationInput, PageRef, Target } from "../core/types";
import { START_PICKING } from "../messages";
import type { Located } from "./actions";
import { Bubbles } from "./bubbles";
import { Form } from "./form";
import { Layer } from "./layer";
import { Picker } from "./picker";
import type { Selection } from "./selection";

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
  /** 書きかけを、知らないうちに捨てない */
  const isWriting = () => {
    if (form.isOpen) layer.notify("入力中の指摘を、先に保存するか「やめる」を押してください。");
    return form.isOpen;
  };
  const bubbles = new Bubbles(layer, session.me, {
    onEdit: ({ annotation, marks }, at) => {
      if (isWriting()) return;
      const original = annotation.targets.map((target, i) => ({
        target: Promise.resolve(target),
        mark: marks[i] ?? null,
      }));
      const selected: Selection[] = [...original];
      openForm({
        at,
        page: annotation.page,
        initial: annotation,
        selected,
        save: (input, targets) => {
          // すべて選び直したら、画面サイズなどの記録も今のものに替える
          const isKept = selected.some((selection) => original.includes(selection));
          const environment = isKept ? undefined : currentEnvironment();
          return send("updateDraft", { id: annotation.id, input, targets, environment });
        },
      });
    },
    onDelete: async (annotation) => {
      await send("deleteDraft", { id: annotation.id });
      await load();
    },
    onRepaste: (located) => {
      if (!isWriting()) repaste(located);
    },
    onMoveBalloon: async ({ id }, balloon) => {
      await send("moveBalloon", { id, balloon });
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
      guide: "指摘したい場所をドラッグで囲むか、クリックしてください（Escでやめる）",
      onPick: (selection, at) => {
        // 入力中にページが変わってもよいように、選んだときの状態を記録する
        const context = { page: currentPage(), ...currentEnvironment() };
        openForm({
          at,
          page: context.page,
          selected: [selection],
          save: (input, targets) => send("createDraft", { input, context: { ...context, targets } }),
        });
      },
    });
  }

  /** 見つからない場所だけを、1つずつ選び直す。全部選び終えるまで保存しない */
  function repaste({ annotation, marks, missing }: Located): void {
    const replaced = new Map<number, Selection>();
    const outline = () =>
      layer.outline(
        marks.map((mark, i) => (missing.includes(i) ? null : mark) ?? replaced.get(i)?.mark ?? null),
      );
    const save = async () => {
      if (!isSamePage(currentPage(), annotation.page)) {
        throw new Error("別のページに移ったため、貼り直しをやめました。");
      }
      const targets = await Promise.all(
        annotation.targets.map((target, i) => replaced.get(i)?.target ?? target),
      );
      const environment = replaced.size === targets.length ? currentEnvironment() : undefined;
      await send("updateDraft", { id: annotation.id, input: annotation, targets, environment });
      await load();
    };
    const next = () => {
      outline();
      const index = missing[replaced.size];
      if (index === undefined) {
        layer.outline([]);
        save().catch((error: unknown) =>
          layer.notify(error instanceof Error ? error.message : "貼り直せませんでした。"),
        );
        return;
      }
      const which = marks.length > 1 ? `${index + 1}番の` : "";
      picker.start({
        guide: `${which}新しい場所をドラッグで囲むか、クリックしてください（Escでやめる）`,
        onPick: (selection) => {
          replaced.set(index, selection);
          next();
        },
        onCancel: () => layer.outline([]),
      });
    };
    bubbles.closeDetail();
    next();
  }

  function openForm({ at, page: formPage, initial, selected, save }: FormSession): void {
    form.close();
    const refresh = () => {
      layer.outline(selected.map(({ mark }) => mark));
      form.showTargets(
        selected.map(({ mark }) => ({ found: mark !== null })),
        {
          onReplace: choose,
          onRemove: (index) => {
            selected.splice(index, 1);
            refresh();
          },
        },
      );
    };
    const canChoose = () => {
      if (isSamePage(currentPage(), formPage)) return true;
      form.showProblem("別のページに移ったため、場所を選べません。元のページに戻ってください。");
      return false;
    };
    /** index の場所を選び直す。index が今の数と同じなら、新しく足す */
    const choose = (index: number) => {
      if (!canChoose()) return;
      form.hide();
      const what = index < selected.length ? "新しい場所" : "一緒に指摘したい場所";
      picker.start({
        guide: `${what}をドラッグで囲むか、クリックしてください（Escで入力に戻る）`,
        onPick: (selection, at) => {
          form.reveal(at);
          if (!canChoose()) return;
          selected[index] = selection;
          refresh();
        },
        onCancel: () => form.reveal(),
      });
    };
    addTarget = () => choose(selected.length);
    form.open({
      at,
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
    onChange: () => {
      layer.attach();
      return bubbles.resolve();
    },
    onPopup: () => layer.raise(),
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

interface FormSession {
  at: Box;
  page: PageRef;
  initial?: AnnotationInput;
  selected: Selection[];
  save: (input: AnnotationInput, targets: Target[]) => Promise<unknown>;
}

/** スクロール、中身の変化、読み込みを伴わないページの切り替えを見張る */
function watchPage(handlers: {
  onMove: () => void;
  onPopup: () => void;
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
  window.addEventListener("resize", change);
  document.fonts.addEventListener("loadingdone", change);
  document.addEventListener(
    "toggle",
    (event) => {
      if (event.target instanceof Element && event.target.localName === HOST_TAG) return;
      if ((event as ToggleEvent).newState === "open") handlers.onPopup();
      change();
    },
    { capture: true },
  );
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
