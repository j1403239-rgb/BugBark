import type { Annotation } from "../core/types";
import type { Point } from "../core/position";

/** 1件の指摘と、その要素が今のページで見つかっているか */
export interface Located {
  author: string;
  annotation: Annotation;
  /** targets と同じ順。見つからないものは null */
  elements: (Element | null)[];
  /** 印を出せない要素の番号（0から） */
  missing: number[];
}

export interface Handlers {
  onEdit: (located: Located, at: Point) => void;
  onDelete: (annotation: Annotation) => Promise<void>;
  onRepaste: (located: Located) => void;
}
