import type { Box } from "../core/position";
import type { Annotation, Point, Posted } from "../core/types";
import type { Mark } from "./placement";

/** 1件の指摘と、指した場所が今のページで見つかっているか */
export interface Located extends Posted {
  /** targets と同じ順。見つからないものは null */
  marks: (Mark | null)[];
  /** 印を出せない場所の番号（0から） */
  missing: number[];
}

/** 例: 「花子」。共有していないものは、名前の代わりに「下書き」と出す */
export function describeSource({ stage, author }: Posted): string {
  if (stage === "draft") return "下書き";
  return stage === "waiting" ? `${author.name}（送信待ち）` : author.name;
}

export interface Handlers {
  onEdit: (located: Located, at: Box) => void;
  onDelete: (annotation: Annotation) => Promise<void>;
  /** 下書きを、この1件だけ共有する */
  onShare: (annotation: Annotation) => Promise<void>;
  onRepaste: (located: Located) => void;
  onMoveBalloon: (annotation: Annotation, balloon: Point) => Promise<void>;
  /** 表示の切り替え。変わるのは、このPCでの見え方だけ */
  onHidePerson: (personId: string, hidden: boolean) => Promise<void>;
  onHide: (ids: string[], hidden: boolean) => Promise<void>;
}
