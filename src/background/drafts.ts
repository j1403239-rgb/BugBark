import { createAnnotation, updateAnnotation } from "../core/annotation";
import { isSamePage } from "../core/page";
import { canModify } from "../core/permission";
import type {
  Annotation,
  AnnotationContext,
  AnnotationInput,
  Config,
  DraftFile,
  PageRef,
} from "../core/types";

const KEY = "drafts";

/** 段階3でGitHubのユーザー名に置き換えるまでの仮の名前 */
export const LOCAL_USER = "local-user";

async function read(): Promise<DraftFile> {
  const stored = await chrome.storage.local.get(KEY);
  return (
    (stored[KEY] as DraftFile | undefined) ?? { schemaVersion: 1, author: LOCAL_USER, annotations: [] }
  );
}

let queue: Promise<unknown> = Promise.resolve();

/** 複数のタブから同時に保存しても上書きし合わないよう、1つずつ順に行う */
function change<T>(edit: (file: DraftFile) => T): Promise<T> {
  const run = queue.then(async () => {
    const file = await read();
    const result = edit(file);
    await chrome.storage.local.set({ [KEY]: file });
    return result;
  });
  queue = run.catch(() => undefined);
  return run;
}

function indexOfMine(file: DraftFile, id: string): number {
  if (!canModify(file.author, LOCAL_USER)) throw new Error("ほかの人の指摘は変えられません。");
  const index = file.annotations.findIndex((annotation) => annotation.id === id);
  if (index < 0) throw new Error("この指摘は、すでに消されています。");
  return index;
}

export async function listDrafts(page: PageRef): Promise<DraftFile> {
  const file = await read();
  return {
    ...file,
    annotations: file.annotations.filter((annotation) => isSamePage(annotation.page, page)),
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

export function updateDraft(id: string, input: AnnotationInput): Promise<Annotation> {
  return change((file) => {
    const index = indexOfMine(file, id);
    const updated = updateAnnotation(file.annotations[index]!, input, new Date().toISOString());
    file.annotations[index] = updated;
    return updated;
  });
}

export function deleteDraft(id: string): Promise<null> {
  return change((file) => {
    file.annotations.splice(indexOfMine(file, id), 1);
    return null;
  });
}
