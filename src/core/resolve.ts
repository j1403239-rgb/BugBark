import { hashAll, isListItem, readImageSource, readLevel, readText } from "./fingerprint";
import { findAnchor, isPathSelector } from "./selectors";
import type { Hasher, Resolution, Target } from "./types";

/**
 * 手がかりから要素を探す。
 * 「間違った場所に出すくらいなら出さない」ので、確信が持てないときは found にしない。
 */
export async function resolveTarget(
  target: Target,
  root: Document,
  hash: Hasher,
): Promise<Resolution> {
  const direct = target.selectors.filter((selector) => !isPathSelector(selector));
  const paths = target.selectors.filter(isPathSelector);
  let unsure = false;

  for (const selector of direct) {
    const matches = queryAll(root, selector);
    const only = matches.length === 1 ? matches[0] : undefined;
    if (only?.localName === target.tag) return { status: "found", element: only };
    if (matches.length > 0) unsure = true;
  }

  for (const selector of paths) {
    const element = queryAll(root, selector)[0];
    if (!element || element.localName !== target.tag) continue;
    const limit = selector.startsWith("body > ") ? root.body : (findAnchor(element)?.element ?? root.body);
    // 目印があったはずなのに消えているときは、中身まで同じでなければ別の要素とみなす
    const trusted = direct.length === 0 || (await hasSameContent(element, target, hash));
    if (trusted && (await hasSameNeighbors(element, limit, target, hash))) {
      return { status: "found", element };
    }
    unsure = true;
  }
  return { status: unsure ? "ambiguous" : "notFound" };
}

function queryAll(root: Document, selector: string): Element[] {
  try {
    return [...root.querySelectorAll(selector)];
  } catch {
    return [];
  }
}

async function hasSameContent(element: Element, target: Target, hash: Hasher): Promise<boolean> {
  const source = element instanceof HTMLImageElement ? readImageSource(element) : null;
  const [text, image] = await hashAll([readText(element), source], hash);
  if (target.textHash !== null) return text === target.textHash;
  const srcHash = target.image?.srcHash ?? null;
  return srcHash !== null && image === srcHash;
}

async function hasSameNeighbors(
  element: Element,
  limit: Element,
  target: Target,
  hash: Hasher,
): Promise<boolean> {
  for (const recorded of target.siblings) {
    const node = ancestorAt(element, recorded.depth, limit);
    if (!node) break;
    const level = readLevel(node, recorded.depth);
    const [self, prev, next] = await hashAll([level.self, level.prev, level.next], hash);
    if (recorded.selfHash !== null && recorded.selfHash === self) continue;

    // 自分の文字が違うときは、前後が同じ場合だけ「同じ要素の文字が変わった」とみなす
    const sameNeighbors =
      recorded.count === level.count && recorded.prevHash === prev && recorded.nextHash === next;
    const hasEvidence = recorded.count > 1 || !isListItem(node);
    if (!sameNeighbors || !hasEvidence) return false;
  }
  return true;
}

/** limit より下にある祖先だけを返す */
function ancestorAt(element: Element, depth: number, limit: Element): Element | null {
  let node: Element | null = element;
  for (let i = 0; i < depth && node && node !== limit; i++) node = node.parentElement;
  return node === limit ? null : node;
}
