import type { Box } from "../core/position";
import type { Annotation, Point } from "../core/types";
import type { Mark } from "./selection";

/** 1件の指摘と、指した場所が今のページで見つかっているか */
export interface Located {
  author: string;
  annotation: Annotation;
  /** targets と同じ順。見つからないものは null */
  marks: (Mark | null)[];
  /** 印を出せない場所の番号（0から） */
  missing: number[];
}

export interface Handlers {
  onEdit: (located: Located, at: Box) => void;
  onDelete: (annotation: Annotation) => Promise<void>;
  onRepaste: (located: Located) => void;
  onMoveBalloon: (annotation: Annotation, balloon: Point) => Promise<void>;
}
