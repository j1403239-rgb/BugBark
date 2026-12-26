/** BugBark がページに足す、ただ1つの要素 */
export const HOST_TAG = "bugbark-root";

/** 同じ親を持つ要素（自分を含む）。BugBark が足した要素は数えない */
export function siblingsOf(element: Element): Element[] {
  const children = [...(element.parentElement?.children ?? [element])];
  return children.filter((child) => child.localName !== HOST_TAG);
}
