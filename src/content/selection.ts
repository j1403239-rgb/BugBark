import { currentEnvironment } from "../core/browser";
import { describeTarget } from "../core/fingerprint";
import { type Box, centerOf, pointBox, referenceBox, similarity, toArea, toRatio } from "../core/position";
import { findRanges, recordText } from "../core/text";
import type { Target } from "../core/types";
import { hash } from "./api";
import type { Mark } from "./placement";


/** 選んだ場所と、その手がかり（計算が終わるのを待たずに入力を始められるようにする） */
export interface Selection {
  target: Promise<Target>;
  /** 今のページで見つかっていなければ null */
  mark: Mark | null;
}

/** 画面の上で選んだ範囲。1点を指したときは、大きさが0の範囲 */
export function select(element: Element, drawn: Box): Selection {
  const { width, height } = element.getBoundingClientRect();
  const { viewport, os } = currentEnvironment();
  const reference = referenceBox(element);
  const place = {
    offset: toRatio(reference, centerOf(drawn)),
    area: drawn.width > 0 ? toArea(reference, drawn) : null,
    text: recordText(element, drawn),
  };
  const target = describeTarget(
    element,
    place,
    { width, height },
    { viewportWidth: viewport.width, os },
    hash,
  );
  target.catch(() => {});
  return { target, mark: { element, place, ranges: place.text ? findRanges(element, place.text) : [] } };
}

export const selectPoint = (element: Element, x: number, y: number) => select(element, pointBox({ x, y }));

const SAMPLES = 9;

/**
 * 囲んだ範囲の目印にする要素を選ぶ。範囲ともっともよく重なる要素にすると、
 * 少しはみ出して囲んでも中のボタンが選ばれ、まわりの大きな枠は選ばれない。
 */
export function findAnchor(
  drawn: Box,
  elementAt: (x: number, y: number) => Element | null,
): Element | null {
  const found = new Set<Element>();
  for (let row = 0; row < SAMPLES; row++) {
    for (let column = 0; column < SAMPLES; column++) {
      const x = drawn.left + (drawn.width * (column + 0.5)) / SAMPLES;
      const y = drawn.top + (drawn.height * (row + 0.5)) / SAMPLES;
      let node = elementAt(x, y);
      while (node && node !== document.documentElement && !found.has(node)) {
        found.add(node);
        // 重なって出ているメニューなどから、その下のページへはたどらない
        node = getComputedStyle(node).position === "fixed" ? null : node.parentElement;
      }
    }
  }
  let best: Element | null = null;
  let bestScore = 0;
  for (const element of found) {
    const score = similarity(drawn, referenceBox(element));
    if (score > bestScore) [best, bestScore] = [element, score];
  }
  return best;
}
