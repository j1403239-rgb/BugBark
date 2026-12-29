import { isConnected, isOutdated, OUTDATED, send } from "../client";
import { currentEnvironment } from "../core/browser";
import { HOST_TAG } from "../core/host";
import { isSamePage, toPageRef } from "../core/page";
import type { Box } from "../core/position";
import type { AnnotationInput, PageRef, Target } from "../core/types";
import { BOARD_CHANGED, START_PICKING, TOGGLE_DISPLAY } from "../messages";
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
  start().catch(async (error: unknown) => {
    if (await isOutdated()) new Layer().notify(OUTDATED);
    else console.warn("BugBark:", error);
  });
}

async function start(): Promise<void> {
  const ready = setup();
  // 合図を取りこぼさないよう、準備が終わる前から受け付ける
  chrome.runtime.onMessage.addListener((message: { type?: string }, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) return false;
    const respond = (run: (app: App) => void) => {
      ready.then(run, () => {});
      sendResponse({ ok: true });
    };
    if (message.type === START_PICKING) respond((app) => app.pick());
    if (message.type === BOARD_CHANGED) respond((app) => app.refresh());
    if (message.type === TOGGLE_DISPLAY) respond((app) => app.toggleDisplay());
    return false;
  });
  await ready;
}

interface App {
  pick: () => void;
  refresh: () => void;
  toggleDisplay: () => void;
}

async function setup(): Promise<App> {
  let session = await send("getSession", {});
  const currentPage = () => toPageRef(location.href, session.config.pageKeys);
  const isSame = (a: PageRef, b: PageRef) => isSamePage(a, b, session.config);
  let page = currentPage();
  /** 指摘や設定が変わったが、まだ画面に反映していない */
  let isStale = false;

  const layer = new Layer();
  const picker = new Picker(layer);
  const form = new Form(layer);
  let addTarget: (() => void) | null = null;
  /** 書きかけを、知らないうちに捨てない */
  const isWriting = () => {
    if (form.isOpen) layer.notify("入力中の指摘を、先に保存するか「やめる」を押してください。");
    return form.isOpen;
  };
  const bubbles = new Bubbles(layer, {
    onEdit: ({ annotation, marks, stage }, at) => {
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
        saveLabel: stage === "draft" ? "下書きに保存" : "保存して共有",
        selected,
        save: (input, targets) => {
          // すべて選び直したら、画面サイズなどの記録も今のものに替える
          const isKept = selected.some((selection) => original.includes(selection));
          const environment = isKept ? undefined : currentEnvironment();
          return send("updateAnnotation", { id: annotation.id, input, targets, environment });
        },
      });
    },
    onDelete: async (annotation) => {
      await send("deleteAnnotation", { id: annotation.id });
      await load();
    },
    onShare: async ({ id }) => {
      await send("shareDraft", { id });
      await load();
    },
    onRepaste: (located) => {
      if (!isWriting()) repaste(located);
    },
    onMoveBalloon: async ({ id }, balloon) => {
      await send("moveBalloon", { id, balloon });
    },
    onHidePerson: async (personId, hidden) => {
      await send("setHidden", { personId, hidden });
      await load();
    },
    onHide: async (ids, hidden) => {
      await send("setItemsHidden", { ids, hidden });
      await load();
    },
  });

  async function load(canShow = () => true): Promise<void> {
    const requested = page;
    const { items, people } = await send("listAnnotations", { page: requested });
    if (requested !== page) return;
    if (canShow()) await bubbles.show(items, people);
    else isStale = true;
  }

  /** 書いている途中や読んでいる途中は、画面を変えない（F-12） */
  const canRefresh = () => !document.hidden && !form.isOpen && !picker.isActive && !bubbles.isBusy;

  /** ほかの人の変更を画面に出す。今は出せないときは、手が空いてから出す */
  async function refresh(): Promise<void> {
    isStale = !canRefresh();
    if (isStale) return;
    session = await send("getSession", {});
    page = currentPage();
    await load(canRefresh);
  }

  /** 何もないページに見えるように、このタブの表示をまとめて消す。読み込み直すと戻る（F-45） */
  function setHidden(hidden: boolean): void {
    if (hidden) picker.stop();
    layer.setHidden(hidden);
    bubbles.reposition();
  }

  function pick(): void {
    if (layer.isHidden) setHidden(false);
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
          saveLabel: "下書きに保存",
          selected: [selection],
          save: async (input, targets) => {
            await send("createDraft", { input, context: { ...context, targets } });
            if (session.joined) layer.notify("下書きに保存しました。吹き出しの「共有する」を押すと、チームに届きます。");
          },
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
      if (!isSame(currentPage(), annotation.page)) {
        throw new Error("別のページに移ったため、貼り直しをやめました。");
      }
      const targets = await Promise.all(
        annotation.targets.map((target, i) => replaced.get(i)?.target ?? target),
      );
      const environment = replaced.size === targets.length ? currentEnvironment() : undefined;
      await send("updateAnnotation", { id: annotation.id, input: annotation, targets, environment });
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

  function openForm({ at, page: formPage, initial, saveLabel, selected, save }: FormSession): void {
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
      if (isSame(currentPage(), formPage)) return true;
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
      saveLabel,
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
      if (isSame(next, page)) {
        if (isStale) await refresh();
        return;
      }
      page = next;
      picker.stop();
      await load();
    },
  });

  await load();
  return { pick, refresh: () => refresh().catch(report), toggleDisplay: () => setHidden(!layer.isHidden) };
}

interface FormSession {
  at: Box;
  page: PageRef;
  initial?: AnnotationInput;
  saveLabel: string;
  selected: Selection[];
  save: (input: AnnotationInput, targets: Target[]) => Promise<unknown>;
}

function report(error: unknown): void {
  if (isConnected()) console.warn("BugBark:", error);
}

/** スクロール、中身の変化、読み込みを伴わないページの切り替えを見張る */
function watchPage(handlers: {
  onMove: () => void;
  onPopup: () => void;
  onChange: () => Promise<void>;
  onTick: () => Promise<void>;
}): void {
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
