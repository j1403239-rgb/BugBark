import { IGNORED } from "./fingerprint";
import { type Box, round } from "./position";
import type { TextRange } from "./types";

type Margin = TextRange["margin"];

/** 枠が文字からこれより離れていれば、文字への指摘とはみなさない（文字の高さを1とする） */
const MAX_MARGIN: Margin = { left: 4, top: 1.5, right: 4, bottom: 1.5 };

/** 人が入力する場所の文字は、数えもしない */
function textNodes(element: Element): Text[] {
  if (element.closest(IGNORED)) return [];
  const walker = element.ownerDocument.createTreeWalker(
    element,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    (node) => {
      if (node.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
      return (node as Element).matches(IGNORED) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
    },
  );
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  return nodes;
}

/** 空白は、HTMLの書き方だけでも変わるので数えない */
const countOf = (text: string) => text.replace(/\s/g, "").length;

/**
 * 指した場所が文字の上なら、要素の中の何文字目から何文字目かを記録する。
 * 画面の幅やOSが違うと文の折り返す位置が変わり、要素に対する割合だけでは別の文字を指してしまうため。
 */
export function recordText(element: Element, drawn: Box): TextRange | null {
  if (isWhole(element, drawn)) return null;
  const range = element.ownerDocument.createRange();
  let length = 0;
  let start = -1;
  let end = -1;
  let isInside = false;
  for (const node of textNodes(element)) {
    range.selectNodeContents(node);
    // 離れた文は、1文字ずつ調べない
    if (![...range.getClientRects()].some((line) => touches(line, drawn))) {
      length += countOf(node.data);
      isInside = false;
      continue;
    }
    for (let i = 0, size = 1; i < node.data.length; i += size) {
      size = node.data.codePointAt(i)! > 0xffff ? 2 : 1;
      if (/\s/.test(node.data[i]!)) continue;
      range.setStart(node, i);
      range.setEnd(node, i + size);
      // 絵文字の一部など、幅のないものは前の文字と一緒に扱う
      const box = [...range.getClientRects()].find(({ width }) => width > 0);
      if (box) isInside = holds(drawn, box);
      if (isInside) {
        // 2段組みの片側など、続いていない文字は、1つの範囲で表せない
        if (start >= 0 && end !== length) return null;
        if (start < 0) start = length;
        end = length + size;
      }
      length += size;
    }
  }
  if (start < 0) return null;

  const lines = joinLines(findRanges(element, { start, end, length }).flatMap((found) => [...found.getClientRects()]));
  const [box, other] = groupLines(lines);
  if (!box || other) return null;
  const unit = lines[0]!.height;
  const margin = {
    left: round((box.left - drawn.left) / unit),
    top: round((box.top - drawn.top) / unit),
    right: round((drawn.left + drawn.width - box.left - box.width) / unit),
    bottom: round((drawn.top + drawn.height - box.top - box.height) / unit),
  };
  const isFar = (Object.keys(margin) as (keyof Margin)[]).some((side) => margin[side] > MAX_MARGIN[side]);
  return isFar ? null : { start, end, length, margin };
}

/** 記録した文字を探す。見つからなければ空。文字の入れ物ごとに分けて返す */
export function findRanges(element: Element, { start, end, length }: Omit<TextRange, "margin">): Range[] {
  const nodes = textNodes(element).map((node) => ({ node, count: countOf(node.data) }));
  const total = nodes.reduce((sum, { count }) => sum + count, 0);
  // 増減があれば、指した文字を直したとみなす。前は先頭から、後ろは末尾から数えると、直した部分が残る
  const added = total - length;
  const last = end + added;
  if (last <= start || added > Math.max(end - start, 10)) return [];

  const ranges: Range[] = [];
  let position = 0;
  for (const { node, count } of nodes) {
    const from = Math.max(start - position, 0);
    const to = Math.min(last - position, count);
    position += count;
    if (from >= to) continue;
    const range = element.ownerDocument.createRange();
    range.setStart(node, indexOf(node.data, from));
    range.setEnd(node, indexOf(node.data, to - 1) + 1);
    ranges.push(range);
  }
  return ranges;
}

/** 空白を除いて count 番目の文字が、元の文では何番目か */
function indexOf(text: string, count: number): number {
  let left = count;
  for (let i = 0; i < text.length; i++) {
    if (!/\s/.test(text[i]!) && left-- === 0) return i;
  }
  return text.length;
}

/** 文字の今の位置に合わせた枠。折り返して離れたときは2つになる */
export function placeText(ranges: Range[], { left, top, right, bottom }: Margin): Box[] {
  const lines = joinLines(ranges.flatMap((range) => [...range.getClientRects()]));
  const unit = lines[0]?.height ?? 0;
  return groupLines(lines).map((box) => ({
    left: box.left - left * unit,
    top: box.top - top * unit,
    width: box.width + (left + right) * unit,
    height: box.height + (top + bottom) * unit,
  }));
}

/** 太字などで分かれている文字を、行ごとにまとめる */
export function joinLines(parts: Box[]): Box[] {
  const lines: Box[] = [];
  for (const part of parts) {
    if (!part.width || !part.height) continue;
    const line = lines.at(-1);
    const shared = line ? overlap(line.top, line.height, part.top, part.height) : 0;
    if (line && shared >= Math.min(line.height, part.height) / 2) lines[lines.length - 1] = union(line, part);
    else lines.push(part);
  }
  return lines;
}

/** 行の終わりと次の行の初めに分かれたときだけ別々に、ほかは1つにまとめて囲む */
export function groupLines(lines: Box[]): Box[] {
  const [first, second] = lines;
  if (!first) return [];
  if (second && lines.length === 2 && overlap(first.left, first.width, second.left, second.width) <= 0) return lines;
  return [lines.reduce(union)];
}

function union(a: Box, b: Box): Box {
  const left = Math.min(a.left, b.left);
  const top = Math.min(a.top, b.top);
  return {
    left,
    top,
    width: Math.max(a.left + a.width, b.left + b.width) - left,
    height: Math.max(a.top + a.height, b.top + b.height) - top,
  };
}

const overlap = (a: number, aLength: number, b: number, bLength: number) =>
  Math.min(a + aLength, b + bLength) - Math.max(a, b);

const touches = (a: Box, b: Box) =>
  overlap(a.left, a.width, b.left, b.width) >= 0 && overlap(a.top, a.height, b.top, b.height) >= 0;

/** 1点なら、その文字の上か。囲みなら、文字の中心が入っているか */
function holds(drawn: Box, character: Box): boolean {
  if (drawn.width === 0) return touches(drawn, character);
  const center = character.left + character.width / 2;
  const shared = overlap(drawn.top, drawn.height, character.top, character.height);
  return (
    center >= drawn.left &&
    center <= drawn.left + drawn.width &&
    shared >= Math.min(drawn.height, character.height) / 2
  );
}

/** ボタンなどを丸ごと囲んだか。そのときは、文字ではなく要素に合わせる */
function isWhole(element: Element, drawn: Box): boolean {
  if (getComputedStyle(element).display === "inline") return false;
  const { left, top, width, height } = element.getBoundingClientRect();
  const sharedWidth = overlap(left, width, drawn.left, drawn.width);
  const sharedHeight = overlap(top, height, drawn.top, drawn.height);
  return sharedWidth > 0 && sharedHeight > 0 && sharedWidth * sharedHeight >= width * height * 0.9;
}
