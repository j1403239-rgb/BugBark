import { HOST_TAG, siblingsOf } from "./host";
import { buildSelectors } from "./selectors";
import type { Hasher, Place, SiblingLevel, Size, Target } from "./types";

/** 人が文字を入れる場所。ここの文字は、ハッシュにもしない */
const EDITABLE =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="searchbox"]';
export const IGNORED = `${EDITABLE}, script, style, noscript, template, ${HOST_TAG}`;

/** これより長い文字は「まとまり」とみなし、見出しか書き出しだけを比べる */
const LONG_TEXT = 300;
const HEAD_LENGTH = 100;

export function readText(element: Element): string | null {
  if (element.closest(IGNORED)) return null;
  const parts: string[] = [];
  const collect = (node: Node) => {
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) parts.push(child.nodeValue ?? "");
      else if (child instanceof Element && !child.matches(IGNORED)) {
        parts.push(" ");
        collect(child);
        parts.push(" ");
      }
    }
  };
  collect(element);
  return parts.join("").replace(/\s+/g, " ").trim() || null;
}

/** 兄弟どうしを見分けるための短い文字。大きな領域は中身がよく変わるので、見出しで代表させる */
function readLabel(element: Element | null): string | null {
  if (!element) return null;
  const text = readText(element);
  if (!text || text.length <= LONG_TEXT) return text;
  const heading = element.querySelector("h1, h2, h3, h4, h5, h6, legend, caption");
  return (heading && readText(heading)) || text.slice(0, HEAD_LENGTH);
}

/** 1つしかなくても「並びの中の1件」とみなす要素 */
export function isListItem(element: Element): boolean {
  return element.matches('tr, li, [role="row"], [role="listitem"]');
}

export interface RawLevel {
  depth: number;
  index: number;
  count: number;
  self: string | null;
  prev: string | null;
  next: string | null;
}

export function readLevel(element: Element, depth: number): RawLevel {
  const siblings = siblingsOf(element);
  const index = siblings.indexOf(element);
  return {
    depth,
    index,
    count: siblings.length,
    self: readLabel(element),
    prev: readLabel(siblings[index - 1] ?? null),
    next: readLabel(siblings[index + 1] ?? null),
  };
}

/**
 * 並び順で要素を探したとき、隣の要素と取り違えていないかを確かめるための記録。
 * 取り違えが起こりうる段（同じ種類の兄弟がいる段）だけを残す。
 */
function readLevels(element: Element): RawLevel[] {
  const { body } = element.ownerDocument;
  const levels: RawLevel[] = [];
  let hasNeighbors = false;
  let depth = 0;
  for (let node: Element | null = element; node && node !== body; node = node.parentElement, depth++) {
    const siblings = siblingsOf(node).filter((other) => other !== node);
    const hasTwin = siblings.some((other) => other.localName === node.localName);
    if (depth > 0 && hasNeighbors && !hasTwin && !isListItem(node)) continue;
    const level = readLevel(node, depth);
    if (siblings.some((other) => readLabel(other) === level.self)) level.self = null;
    levels.push(level);
    hasNeighbors ||= siblings.length > 0;
  }
  return levels;
}

/** 画像の場所。配信元と「?」以降は環境やログインで変わるので除く */
export function readImageSource(image: HTMLImageElement): string | null {
  const source = image.getAttribute("src");
  if (!source) return null;
  if (source.startsWith("data:")) return source;
  try {
    const url = new URL(source, image.baseURI);
    return url.protocol === "blob:" ? null : url.pathname;
  } catch {
    return null;
  }
}

/** 対象の要素の手がかりを作る。ページが変わる前に読み終えるよう、ハッシュの計算は最後にまとめて行う */
export async function describeTarget(
  element: Element,
  place: Place,
  size: Size,
  measured: Target["measured"],
  hash: Hasher,
): Promise<Target> {
  const selectors = buildSelectors(element);
  const text = readText(element);
  const levels = readLevels(element);
  const image = element instanceof HTMLImageElement ? element : null;
  const source = image && readImageSource(image);
  const naturalSize = image && { width: image.naturalWidth, height: image.naturalHeight };

  const hashed = await hashAll([text, source, ...levels.flatMap((l) => [l.self, l.prev, l.next])], hash);
  const [textHash = null, srcHash = null, ...levelHashes] = hashed;
  return {
    selectors,
    tag: element.localName,
    textHash,
    size,
    offset: place.offset,
    area: place.area,
    text: place.text,
    image: naturalSize && { srcHash, naturalSize },
    measured,
    siblings: levels.map(
      ({ depth, index, count }, i): SiblingLevel => ({
        depth,
        index,
        count,
        selfHash: levelHashes[i * 3] ?? null,
        prevHash: levelHashes[i * 3 + 1] ?? null,
        nextHash: levelHashes[i * 3 + 2] ?? null,
      }),
    ),
  };
}

/** null はそのまま残し、文字だけをハッシュにする */
export async function hashAll(texts: (string | null)[], hash: Hasher): Promise<(string | null)[]> {
  const present = texts.filter((text): text is string => text !== null);
  const hashes = present.length > 0 ? await hash(present) : [];
  let next = 0;
  return texts.map((text) => (text === null ? null : (hashes[next++] ?? null)));
}
