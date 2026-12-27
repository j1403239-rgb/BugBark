import { upgradeAnnotation } from "../core/annotation";
import { type Board, EMPTY_BOARD } from "../core/board";
import type { Annotation } from "../core/types";

type Listener = (next: Board, previous: Board) => void;

/** 保存するときの形。下書きだけは、段階1からの形をそのまま使う */
interface Stored extends Partial<Omit<Board, "drafts">> {
  drafts?: { schemaVersion: 1; annotations: Annotation[] };
}

const KEYS = Object.keys(EMPTY_BOARD) as (keyof Board)[];
const listeners: Listener[] = [];
let queue: Promise<unknown> = Promise.resolve();

/** 複数のタブや中継から同時に変えても上書きし合わないよう、1つずつ順に行う */
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task);
  queue = run.catch(() => undefined);
  return run;
}

async function read(): Promise<Board> {
  const { drafts, ...rest } = (await chrome.storage.local.get(KEYS)) as Stored;
  return { ...EMPTY_BOARD, ...rest, drafts: (drafts?.annotations ?? []).map(upgradeAnnotation) };
}

export const readBoard = (): Promise<Board> => enqueue(read);

/** edit は、変えたところだけを新しくして返す。変わった項目だけを、まとめて1回で保存する */
export function changeBoard(edit: (board: Board) => Board): Promise<Board> {
  return enqueue(async () => {
    const previous = await read();
    const next = edit(previous);
    const changed = KEYS.filter((key) => next[key] !== previous[key]);
    if (changed.length === 0) return next;
    const values = changed.map((key) => [
      key,
      key === "drafts" ? { schemaVersion: 1, annotations: next.drafts } : next[key],
    ]);
    await chrome.storage.local.set(Object.fromEntries(values));
    for (const listener of listeners) listener(next, previous);
    return next;
  });
}

export function onBoardChange(listener: Listener): void {
  listeners.push(listener);
}
