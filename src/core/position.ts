import type { Ratio, Size } from "./types";

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);
const round = (value: number) => Math.round(value * 10000) / 10000;

export function toRatio(box: Box, point: Point): Ratio {
  return {
    x: box.width > 0 ? round(clamp((point.x - box.left) / box.width, 0, 1)) : 0.5,
    y: box.height > 0 ? round(clamp((point.y - box.top) / box.height, 0, 1)) : 0.5,
  };
}

export function toPoint(box: Box, ratio: Ratio): Point {
  return { x: box.left + box.width * ratio.x, y: box.top + box.height * ratio.y };
}

export function clampToBox(box: Box, point: Point): Point {
  return {
    x: clamp(point.x, box.left, box.left + box.width),
    y: clamp(point.y, box.top, box.top + box.height),
  };
}

/** object-fit で余白や切り取りがあるとき、画像そのものが占める範囲を求める */
export function fitImage(frame: Box, natural: Size, fit: string, position: string): Box {
  if (!natural.width || !natural.height || !["contain", "cover", "none", "scale-down"].includes(fit)) {
    return frame;
  }
  const contain = Math.min(frame.width / natural.width, frame.height / natural.height);
  const scale = {
    contain,
    cover: Math.max(frame.width / natural.width, frame.height / natural.height),
    none: 1,
    "scale-down": Math.min(1, contain),
  }[fit as "contain" | "cover" | "none" | "scale-down"];
  const width = natural.width * scale;
  const height = natural.height * scale;
  const [x = "50%", y = "50%"] = position.split(" ");
  return {
    left: frame.left + alignment(x, frame.width - width),
    top: frame.top + alignment(y, frame.height - height),
    width,
    height,
  };
}

function alignment(value: string, space: number): number {
  const amount = Number.parseFloat(value);
  if (Number.isNaN(amount)) return space / 2;
  return value.endsWith("%") ? (space * amount) / 100 : amount;
}

/** 位置の基準にする範囲。画像は画像そのもの、それ以外は要素の枠 */
export function referenceBox(element: Element): Box {
  const rect = element.getBoundingClientRect();
  if (!(element instanceof HTMLImageElement)) return rect;
  const style = getComputedStyle(element);
  const px = (value: string) => Number.parseFloat(value) || 0;
  const left = px(style.borderLeftWidth) + px(style.paddingLeft);
  const right = px(style.borderRightWidth) + px(style.paddingRight);
  const top = px(style.borderTopWidth) + px(style.paddingTop);
  const bottom = px(style.borderBottomWidth) + px(style.paddingBottom);
  // 拡大縮小（transform）されていても合うように、見た目の大きさとの比を掛ける
  const scaleX = element.offsetWidth ? rect.width / element.offsetWidth : 1;
  const scaleY = element.offsetHeight ? rect.height / element.offsetHeight : 1;
  const inner = fitImage(
    {
      left,
      top,
      width: element.offsetWidth - left - right,
      height: element.offsetHeight - top - bottom,
    },
    { width: element.naturalWidth, height: element.naturalHeight },
    style.objectFit,
    style.objectPosition,
  );
  return {
    left: rect.left + inner.left * scaleX,
    top: rect.top + inner.top * scaleY,
    width: inner.width * scaleX,
    height: inner.height * scaleY,
  };
}
