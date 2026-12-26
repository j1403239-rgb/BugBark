import { siblingsOf } from "./host";

/** 開発者が付けた目印。作り直しても変わりにくい */
const TEST_ATTRIBUTES = ["data-testid", "data-test-id", "data-test", "data-cy", "data-qa"];

/** 記号の入り組んだ値は個人情報や自動生成のことがあるので、目印として使わない */
const SAFE_VALUE = /^[\w\-:./]{1,100}$/;

/** ライブラリが自動で付けるidは、読み込むたびに変わることがある */
const GENERATED_ID = /\d{3,}|^(radix|headlessui|react-aria|mui|ember|ext-gen|yui|uid)|[0-9a-f]{8,}|[:.]/i;

export function isPathSelector(selector: string): boolean {
  return selector.includes(" > ");
}

/** その要素だけを直接指せる手がかり */
export function directSelectors(element: Element): string[] {
  const root = element.ownerDocument;
  const candidates: string[] = [];
  for (const name of TEST_ATTRIBUTES) {
    const value = element.getAttribute(name);
    if (value && SAFE_VALUE.test(value)) candidates.push(`[${name}="${value}"]`);
  }
  const id = element.id;
  if (/^[A-Za-z][\w-]*$/.test(id) && !GENERATED_ID.test(id)) candidates.push(`#${id}`);
  return candidates.filter((selector) => root.querySelectorAll(selector).length === 1);
}

/** 目印を持つ、いちばん近い祖先 */
export function findAnchor(element: Element): { element: Element; selector: string } | null {
  for (let node = element.parentElement; node && node !== node.ownerDocument.body; node = node.parentElement) {
    const selector = directSelectors(node)[0];
    if (selector) return { element: node, selector };
  }
  return null;
}

function step(element: Element): string {
  const siblings = siblingsOf(element);
  if (!/^[a-z][a-z0-9-]*$/.test(element.localName)) {
    return `*:nth-child(${siblings.indexOf(element) + 1})`;
  }
  const sameTag = siblings.filter((sibling) => sibling.localName === element.localName);
  return `${element.localName}:nth-of-type(${sameTag.indexOf(element) + 1})`;
}

function pathFrom(ancestor: Element, start: string, element: Element): string {
  const steps: string[] = [];
  for (let node: Element | null = element; node && node !== ancestor; node = node.parentElement) {
    steps.unshift(step(node));
  }
  return [start, ...steps].join(" > ");
}

/** 確かな順に並べた手がかり。入力欄の値、リンク先、文字は使わない */
export function buildSelectors(element: Element): string[] {
  const { body } = element.ownerDocument;
  if (element === body || !body.contains(element)) return ["body"];
  const selectors = directSelectors(element);
  const anchor = findAnchor(element);
  if (anchor) selectors.push(pathFrom(anchor.element, anchor.selector, element));
  selectors.push(pathFrom(body, "body", element));
  return selectors;
}
