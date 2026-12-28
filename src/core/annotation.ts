import { cleanPage } from "./page";
import type {
  Annotation,
  AnnotationContext,
  AnnotationInput,
  Environment,
  Kind,
  PageKeys,
  Point,
  Size,
  Target,
} from "./types";

export const KINDS: readonly Kind[] = ["bug", "improve", "good"];

export const KIND_LABELS: Record<Kind, string> = {
  bug: "不具合",
  improve: "改善してほしい",
  good: "良い点",
};

const MAX_TEXT = 10_000;
export const MAX_TARGETS = 50;

/** 足りない入力や長すぎる入力があれば、使う人に見せる文を返す */
export function findInputProblem(input: Partial<AnnotationInput>): string | null {
  if (!input.kind || !KINDS.includes(input.kind)) return "種類を選んでください。";
  if (!input.comment?.trim()) return "コメントを入力してください。";
  const longest = Math.max(...[input.comment, input.steps, input.expected].map((text) => text?.length ?? 0));
  return longest > MAX_TEXT ? `1つの欄に入れられるのは${MAX_TEXT}文字までです。` : null;
}

/** 直した日時。PCの時計がずれていても、直す前より必ず新しくする */
export function nextTime(previous: string, now: Date): string {
  return new Date(Math.max(now.getTime(), Date.parse(previous) + 1)).toISOString();
}

/** 前の版で保存した下書きを、今の形に直す */
export function upgradeAnnotation(stored: Annotation & { target?: Target }): Annotation {
  // 1つの指摘に要素を1つしか付けられなかったころは target だった
  const { target, ...rest } = stored;
  const os = rest.os ?? null;
  const measured = { viewportWidth: rest.viewport.width, os };
  const targets = rest.targets ?? (target ? [target] : []);
  return {
    ...rest,
    os,
    balloon: rest.balloon ?? null,
    targets: targets.map((item) => ({
      ...item,
      area: item.area ?? null,
      text: item.text ?? null,
      measured: item.measured ?? measured,
    })),
  };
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
    page: cleanPage(context.page, meta.pageKeys),
    branch: meta.branch,
    ...pickEnvironment(context),
    balloon: null,
    targets: pickTargets(context.targets),
  };
}

export function updateAnnotation(
  current: Annotation,
  input: AnnotationInput,
  targets: Target[],
  now: string,
  /** すべての要素を選び直したときだけ渡す */
  environment?: Environment,
): Annotation {
  const { steps: _steps, expected: _expected, ...rest } = current;
  return {
    ...rest,
    ...(environment && pickEnvironment(environment)),
    ...cleanInput(input),
    targets: pickTargets(targets),
    updatedAt: now,
  };
}

/** 指している場所は変えずに、吹き出しだけを動かす */
export function moveBalloon(current: Annotation, balloon: Point, now: string): Annotation {
  return { ...current, balloon: pickPoint(balloon), updatedAt: now };
}

export function pickPoint({ x, y }: Point): Point {
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error("吹き出しの位置が正しくありません。");
  return { x: Math.round(x), y: Math.round(y) };
}

function pickEnvironment({ viewport, browser, os }: Environment): Environment {
  return { viewport: pickSize(viewport), browser, os };
}

function pickSize(size: Size): Size {
  return { width: Math.round(size.width), height: Math.round(size.height) };
}

function pickTargets(targets: Target[]): Target[] {
  if (targets.length === 0) throw new Error("指摘する要素を選んでください。");
  if (targets.length > MAX_TARGETS) throw new Error(`1つの指摘で選べる場所は${MAX_TARGETS}か所までです。`);
  return targets.map(pickTarget);
}

function pickTarget(target: Target): Target {
  return {
    selectors: [...target.selectors],
    tag: target.tag,
    textHash: target.textHash,
    size: pickSize(target.size),
    offset: { x: target.offset.x, y: target.offset.y },
    area: target.area && {
      x: target.area.x,
      y: target.area.y,
      width: target.area.width,
      height: target.area.height,
    },
    text: target.text && {
      start: target.text.start,
      end: target.text.end,
      length: target.text.length,
      margin: {
        left: target.text.margin.left,
        top: target.text.margin.top,
        right: target.text.margin.right,
        bottom: target.text.margin.bottom,
      },
    },
    image: target.image && {
      srcHash: target.image.srcHash,
      naturalSize: pickSize(target.image.naturalSize),
    },
    measured: {
      viewportWidth: Math.round(target.measured.viewportWidth),
      os: target.measured.os,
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
