import { toCleanLink, toPageRef } from "./page";
import type {
  Annotation,
  AnnotationContext,
  AnnotationInput,
  Kind,
  PageKeys,
  Size,
  Target,
} from "./types";

export const KINDS: readonly Kind[] = ["bug", "improve", "good"];

export const KIND_LABELS: Record<Kind, string> = {
  bug: "不具合",
  improve: "改善してほしい",
  good: "良い点",
};

/** 足りない入力があれば、使う人に見せる文を返す */
export function findInputProblem(input: Partial<AnnotationInput>): string | null {
  if (!input.kind || !KINDS.includes(input.kind)) return "種類を選んでください。";
  if (!input.comment?.trim()) return "コメントを入力してください。";
  return null;
}

/** 1つの指摘に要素を1つしか付けられなかったころの下書きを、今の形に直す */
export function upgradeAnnotation(stored: Annotation | (Annotation & { target: Target })): Annotation {
  if (!("target" in stored)) return stored;
  const { target, ...rest } = stored;
  return { ...rest, targets: rest.targets ?? [target] };
}

/** 「操作手順」と「期待する動き」は、不具合のときだけ残す（F-03） */
export function cleanInput(input: AnnotationInput): AnnotationInput {
  const problem = findInputProblem(input);
  if (problem) throw new Error(problem);
  const cleaned: AnnotationInput = { kind: input.kind, comment: input.comment.trim() };
  if (input.kind === "bug") {
    const steps = input.steps?.trim();
    const expected = input.expected?.trim();
    if (steps) cleaned.steps = steps;
    if (expected) cleaned.expected = expected;
  }
  return cleaned;
}

export function createAnnotation(
  input: AnnotationInput,
  context: AnnotationContext,
  meta: { id: string; now: string; branch: string; pageKeys: PageKeys },
): Annotation {
  return {
    id: meta.id,
    ...cleanInput(input),
    createdAt: meta.now,
    updatedAt: meta.now,
    // 画面側の作り間違いで余分なものが混ざっても残らないよう、保存する直前にも絞り込む
    page: toPageRef(toCleanLink(context.page), meta.pageKeys),
    branch: meta.branch,
    viewport: pickSize(context.viewport),
    browser: context.browser,
    targets: pickTargets(context.targets),
  };
}

export function updateAnnotation(
  current: Annotation,
  input: AnnotationInput,
  targets: Target[],
  now: string,
): Annotation {
  const { steps: _steps, expected: _expected, ...rest } = current;
  return { ...rest, ...cleanInput(input), targets: pickTargets(targets), updatedAt: now };
}

function pickSize(size: Size): Size {
  return { width: Math.round(size.width), height: Math.round(size.height) };
}

function pickTargets(targets: Target[]): Target[] {
  if (targets.length === 0) throw new Error("指摘する要素を選んでください。");
  return targets.map(pickTarget);
}

function pickTarget(target: Target): Target {
  return {
    selectors: [...target.selectors],
    tag: target.tag,
    textHash: target.textHash,
    size: pickSize(target.size),
    offset: { x: target.offset.x, y: target.offset.y },
    image: target.image && {
      srcHash: target.image.srcHash,
      naturalSize: pickSize(target.image.naturalSize),
    },
    siblings: target.siblings.map(({ depth, index, count, selfHash, prevHash, nextHash }) => ({
      depth,
      index,
      count,
      selfHash,
      prevHash,
      nextHash,
    })),
  };
}
