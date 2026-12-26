import {
  createAnnotation,
  moveBalloon,
  pickPoint,
  updateAnnotation,
  upgradeAnnotation,
} from "../core/annotation";
import { isSamePage } from "../core/page";
import { canModify } from "../core/permission";
import type {
  Annotation,
  AnnotationContext,
  AnnotationInput,
  Config,
  DraftFile,
  Environment,
  PageRef,
  Point,
  Target,
} from "../core/types";

const KEY = "drafts";
/** ほかの人の吹き出しを、このPCだけで動かした位置 */
const VIEW_KEY = "balloons";

/** 段階3で、参加するときに入れた名前に置き換えるまでの仮の名前 */
export const LOCAL_USER = "local-user";

export async function readDrafts(): Promise<DraftFile> {
  const file = (await chrome.storage.local.get(KEY))[KEY] as DraftFile | undefined;
  if (!file) return { schemaVersion: 1, author: LOCAL_USER, annotations: [] };
  return { ...file, annotations: file.annotations.map(upgradeAnnotation) };
}

let queue: Promise<unknown> = Promise.resolve();

/** 複数のタブから同時に保存しても上書きし合わないよう、1つずつ順に行う */
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task);
  queue = run.catch(() => undefined);
  return run;
}

function change<T>(edit: (file: DraftFile) => T): Promise<T> {
  return enqueue(async () => {
    const file = await readDrafts();
    const result = edit(file);
    await chrome.storage.local.set({ [KEY]: file });
    return result;
  });
}

async function readViews(): Promise<Record<string, Point>> {
  return ((await chrome.storage.local.get(VIEW_KEY))[VIEW_KEY] as Record<string, Point>) ?? {};
}

function indexOfMine(file: DraftFile, id: string): number {
  if (!canModify(file.author, LOCAL_USER)) throw new Error("ほかの人の指摘は変えられません。");
  const index = file.annotations.findIndex((annotation) => annotation.id === id);
  if (index < 0) throw new Error("この指摘は、すでに消されています。");
  return index;
}

export async function listDrafts(page: PageRef): Promise<DraftFile> {
  const [file, views] = await Promise.all([readDrafts(), readViews()]);
  const mine = canModify(file.author, LOCAL_USER);
  return {
    ...file,
    annotations: file.annotations
      .filter((annotation) => isSamePage(annotation.page, page))
      .map((annotation) =>
        mine ? annotation : { ...annotation, balloon: views[annotation.id] ?? annotation.balloon },
      ),
  };
}

export function createDraft(
  input: AnnotationInput,
  context: AnnotationContext,
  config: Config,
): Promise<Annotation> {
  return change((file) => {
    const annotation = createAnnotation(input, context, {
      id: crypto.randomUUID(),
      now: new Date().toISOString(),
      branch: config.defaultBranch,
      pageKeys: config.pageKeys,
    });
    file.annotations.push(annotation);
    return annotation;
  });
}

export function updateDraft(
  id: string,
  input: AnnotationInput,
  targets: Target[],
  environment?: Environment,
): Promise<Annotation> {
  return change((file) => {
    const index = indexOfMine(file, id);
    const now = new Date().toISOString();
    const updated = updateAnnotation(file.annotations[index]!, input, targets, now, environment);
    file.annotations[index] = updated;
    return updated;
  });
}

/** 自分の指摘は指摘そのものを変え、ほかの人の指摘は、このPCでの見え方だけを変える */
export function moveDraftBalloon(id: string, balloon: Point): Promise<null> {
  return enqueue(async () => {
    const file = await readDrafts();
    const index = file.annotations.findIndex((annotation) => annotation.id === id);
    if (index < 0) throw new Error("この指摘は、すでに消されています。");
    if (canModify(file.author, LOCAL_USER)) {
      file.annotations[index] = moveBalloon(file.annotations[index]!, balloon, new Date().toISOString());
      await chrome.storage.local.set({ [KEY]: file });
      return null;
    }
    // 消された指摘の分は、残しておかない
    const known = Object.entries(await readViews()).filter(([key]) =>
      file.annotations.some((annotation) => annotation.id === key),
    );
    const views = { ...Object.fromEntries(known), [id]: pickPoint(balloon) };
    await chrome.storage.local.set({ [VIEW_KEY]: views });
    return null;
  });
}

export function deleteDraft(id: string): Promise<null> {
  return change((file) => {
    file.annotations.splice(indexOfMine(file, id), 1);
    return null;
  });
}
