import type { Annotation, Target } from "../src/core/types";

export const target: Target = {
  selectors: ["#buy"],
  tag: "button",
  textHash: `sha256:${"0".repeat(64)}`,
  size: { width: 200, height: 48 },
  offset: { x: 0.5, y: 0.5 },
  area: null,
  text: null,
  image: null,
  measured: { viewportWidth: 1440, os: "Windows" },
  siblings: [{ depth: 0, index: 1, count: 2, selfHash: null, prevHash: `sha256:${"1".repeat(64)}`, nextHash: null }],
};

/** 番号は、1文字から決まった形に作る */
export const idOf = (letter: string) => `${letter.repeat(8)}-0000-4000-8000-000000000000`;

export function sample(letter: string, changes: Partial<Annotation> = {}): Annotation {
  return {
    id: idOf(letter),
    kind: "bug",
    comment: `${letter}のコメント`,
    createdAt: "2026-12-27T00:00:00.000Z",
    updatedAt: "2026-12-27T00:00:00.000Z",
    page: { origin: "https://a.example", path: "/item", query: null, hashPath: null },
    branch: "main",
    viewport: { width: 1440, height: 900 },
    browser: "Chrome 140",
    os: "Windows",
    balloon: null,
    targets: [target],
    ...changes,
  };
}
