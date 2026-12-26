import { describeTarget } from "../core/fingerprint";
import { referenceBox, toRatio } from "../core/position";
import type { Target } from "../core/types";
import { hash } from "./api";
import { currentEnvironment } from "../core/browser";

/** 選んだ要素と、その手がかり（計算が終わるのを待たずに入力を始められるようにする） */
export interface Selection {
  target: Promise<Target>;
  element: Element | null;
}

export function select(element: Element, x: number, y: number): Selection {
  const { width, height } = element.getBoundingClientRect();
  const { viewport, os } = currentEnvironment();
  const target = describeTarget(
    element,
    toRatio(referenceBox(element), { x, y }),
    { width, height },
    { viewportWidth: viewport.width, os },
    hash,
  );
  target.catch(() => {});
  return { target, element };
}
