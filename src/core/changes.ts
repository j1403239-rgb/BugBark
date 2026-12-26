import { hashAll, readImageSource, readText } from "./fingerprint";
import type { Hasher, Size, Target } from "./types";

export type Change = "text" | "size" | "image";

export const CHANGE_LABELS: Record<Change, string> = {
  text: "文字",
  size: "大きさ",
  image: "画像",
};

interface Now {
  size: Size;
  viewportWidth: number;
  os: string | null;
}

/** 指摘したときから、対象の要素の何が変わったか（F-25） */
export async function detectChanges(
  element: Element,
  target: Target,
  now: Now,
  hash: Hasher,
): Promise<Change[]> {
  const image = element instanceof HTMLImageElement ? element : null;
  const [text, source] = await hashAll([readText(element), image && readImageSource(image)], hash);
  const changes: Change[] = [];
  if (text !== target.textHash) changes.push("text");
  if (image && target.image && isImageReplaced(image, source ?? null, target.image)) changes.push("image");
  // 読み込み中の画像は、まだ本来の大きさになっていない
  if (image?.complete !== false && isResized(target, now)) changes.push("size");
  return changes;
}

function isImageReplaced(
  image: HTMLImageElement,
  srcHash: string | null,
  recorded: NonNullable<Target["image"]>,
): boolean {
  if (srcHash !== recorded.srcHash) return true;
  // 画面に合わせて画像を選ぶ書き方では、同じ画像でも元の大きさが変わる
  if (image.srcset || image.parentElement?.localName === "picture") return false;
  const { width, height } = recorded.naturalSize;
  if (!width || !image.naturalWidth) return false;
  return image.naturalWidth !== width || image.naturalHeight !== height;
}

/** OSによる文字の幅の違いや、画面幅に合わせた伸び縮みは、変更とみなさない */
function isResized({ size, measured }: Target, now: Now): boolean {
  const sameScreen =
    measured.os !== null &&
    measured.os === now.os &&
    Math.abs(measured.viewportWidth - now.viewportWidth) <= measured.viewportWidth * 0.02;
  if (!sameScreen) return false;
  const differs = (before: number, after: number) =>
    Math.abs(before - after) > Math.max(4, before * 0.1);
  return differs(size.width, now.size.width) || differs(size.height, now.size.height);
}
