import { cleanInput, MAX_TARGETS } from "./annotation";
import { toOrigin } from "./config";
import { cleanPage } from "./page";
import type { Annotation, Area, ImageInfo, Kind, PageKeys, PageRef, Point, SiblingLevel, Size, Target, TextRange } from "./types";

const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const HASH = /^sha256:[0-9a-f]{64}$/;

/**
 * 外から届いた指摘を調べ、決めた項目だけを、決めた順に取り出す。
 * 保存してはいけないもの（URLの余分な部分や、要素の生の文字）は、ここで必ず落ちるか、断られる。
 */
export function parseAnnotation(raw: unknown, keys: PageKeys): Annotation {
  const item = record(raw);
  return {
    id: matching(item.id, ID),
    ...cleanInput({
      kind: item.kind as Kind,
      comment: string(item.comment),
      steps: optional(item.steps, string),
      expected: optional(item.expected, string),
    }),
    createdAt: date(item.createdAt),
    updatedAt: date(item.updatedAt),
    page: page(item.page, keys),
    branch: short(item.branch),
    viewport: size(item.viewport),
    browser: short(item.browser),
    os: nullable(item.os, short),
    balloon: nullable(item.balloon, point),
    targets: list(item.targets, 1, MAX_TARGETS).map(target),
  };
}

function page(raw: unknown, keys: PageKeys): PageRef {
  const { origin, path, query, hashPath } = record(raw);
  const site = toOrigin(string(origin));
  if (!site || !string(path).startsWith("/")) return fail();
  return cleanPage(
    { origin: site, path: string(path), query: nullable(query, string), hashPath: nullable(hashPath, string) },
    keys,
  );
}

function target(raw: unknown): Target {
  const item = record(raw);
  const measured = record(item.measured);
  return {
    selectors: list(item.selectors, 1, 20).map(string),
    tag: short(item.tag),
    textHash: hash(item.textHash),
    size: size(item.size),
    offset: point(item.offset),
    area: nullable(item.area, area),
    text: nullable(item.text, textRange),
    image: nullable(item.image, image),
    measured: { viewportWidth: number(measured.viewportWidth), os: nullable(measured.os, short) },
    siblings: list(item.siblings, 0, 100).map(sibling),
  };
}

function sibling(raw: unknown): SiblingLevel {
  const { depth, index, count, selfHash, prevHash, nextHash } = record(raw);
  return {
    depth: number(depth),
    index: number(index),
    count: number(count),
    selfHash: hash(selfHash),
    prevHash: hash(prevHash),
    nextHash: hash(nextHash),
  };
}

function image(raw: unknown): ImageInfo {
  const { srcHash, naturalSize } = record(raw);
  return { srcHash: hash(srcHash), naturalSize: size(naturalSize) };
}

function area(raw: unknown): Area {
  return { ...point(raw), ...size(raw) };
}

function textRange(raw: unknown): TextRange {
  const { start, end, length, margin } = record(raw);
  const { left, top, right, bottom } = record(margin);
  return {
    start: number(start),
    end: number(end),
    length: number(length),
    margin: { left: number(left), top: number(top), right: number(right), bottom: number(bottom) },
  };
}

function point(raw: unknown): Point {
  const { x, y } = record(raw);
  return { x: number(x), y: number(y) };
}

function size(raw: unknown): Size {
  const { width, height } = record(raw);
  return { width: number(width), height: number(height) };
}

const hash = (value: unknown) => nullable(value, (text) => matching(text, HASH));

function short(value: unknown): string {
  const text = string(value);
  return text.length <= 200 ? text : fail();
}

function string(value: unknown): string {
  return typeof value === "string" && value.length <= 20_000 ? value : fail();
}

function matching(value: unknown, pattern: RegExp): string {
  return pattern.test(string(value)) ? (value as string) : fail();
}

function number(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fail();
}

function date(value: unknown): string {
  const time = Date.parse(string(value));
  return Number.isNaN(time) ? fail() : new Date(time).toISOString();
}

function list(value: unknown, min: number, max: number): unknown[] {
  return Array.isArray(value) && value.length >= min && value.length <= max ? value : fail();
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : fail();
}

const nullable = <T>(value: unknown, read: (value: unknown) => T): T | null =>
  value === null || value === undefined ? null : read(value);
const optional = <T>(value: unknown, read: (value: unknown) => T): T | undefined =>
  value === undefined ? undefined : read(value);

function fail(): never {
  throw new Error("指摘のデータの形が正しくありません。拡張機能と中継を、同じ版にそろえてください。");
}
