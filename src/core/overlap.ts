import type { Box } from "./position";

/** 点は、画面に出す丸と同じ大きさとみなす */
const MIN_SIZE = 12;
/** となりの行の枠と少し触れただけでは、同じ場所とみなさない */
const MIN_SHARE = 1 / 3;

/** 重なっているものどうしをまとめる。返すのは番号で、並びは元の順のまま。場所が空のものは、ほかとまとめない */
export function groupOverlapping(places: Box[][]): number[][] {
  const groups: number[][] = [];
  places.forEach((boxes, i) => {
    const isTouching = (group: number[]) =>
      group.some((j) => boxes.some((box) => places[j]!.some((other) => isOverlapping(box, other))));
    const touching = groups.filter(isTouching);
    const [first, ...others] = touching;
    if (!first) {
      groups.push([i]);
      return;
    }
    first.push(...others.flat(), i);
    first.sort((a, b) => a - b);
    for (const other of others) groups.splice(groups.indexOf(other), 1);
  });
  return groups;
}

/** 小さいほうから見て、十分に重なっているか */
function isOverlapping(a: Box, b: Box): boolean {
  const [first, second] = [enlarge(a), enlarge(b)];
  const width = Math.min(first.right, second.right) - Math.max(first.left, second.left);
  const height = Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top);
  if (width <= 0 || height <= 0) return false;
  return width * height >= Math.min(sizeOf(first), sizeOf(second)) * MIN_SHARE;
}

function enlarge({ left, top, width, height }: Box) {
  const x = Math.max(MIN_SIZE - width, 0) / 2;
  const y = Math.max(MIN_SIZE - height, 0) / 2;
  return { left: left - x, top: top - y, right: left + width + x, bottom: top + height + y };
}

const sizeOf = ({ left, top, right, bottom }: ReturnType<typeof enlarge>) => (right - left) * (bottom - top);
