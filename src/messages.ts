import type {
  Annotation,
  AnnotationContext,
  AnnotationInput,
  Config,
  Environment,
  PageRef,
  Person,
  Point,
  Posted,
  Target,
} from "./core/types";

export interface Session {
  /** チームに参加しているか */
  joined: boolean;
  config: Config;
}

/** ページ側から background への依頼と、その返事 */
export interface Requests {
  /** background が動かしている版 */
  getVersion: { args: object; result: string };
  getSession: { args: object; result: Session };
  hash: { args: { texts: string[] }; result: string[] };
  /** そのページの指摘と、そのページに指摘のある人だけに絞ったもの */
  listAnnotations: { args: { page: PageRef }; result: { items: Posted[]; people: Person[] } };
  /** 表示を、このPCだけで切り替える。人ごとと、1件ずつ */
  setHidden: { args: { personId: string; hidden: boolean }; result: null };
  setItemsHidden: { args: { ids: string[]; hidden: boolean }; result: null };
  createDraft: { args: { input: AnnotationInput; context: AnnotationContext }; result: Annotation };
  updateAnnotation: {
    args: { id: string; input: AnnotationInput; targets: Target[]; environment?: Environment };
    result: Annotation;
  };
  /** 自分の指摘なら指摘と一緒に、ほかの人の指摘ならこのPCだけに保存する */
  moveBalloon: { args: { id: string; balloon: Point }; result: null };
  deleteAnnotation: { args: { id: string }; result: null };
  /** 下書きを1件だけ共有する */
  shareDraft: { args: { id: string }; result: null };
  /** 拡張機能の画面からだけ使える */
  exportBackup: { args: object; result: { fileName: string; count: number; text: string } };
}

export type RequestType = keyof Requests;
export type RequestMessage = { [T in RequestType]: { type: T } & Requests[T]["args"] }[RequestType];
export type Reply = { ok: true; value: unknown } | { ok: false; error: string };

/** アイコンの画面からページ側への合図 */
export const START_PICKING = "startPicking";
/** 右クリックのメニューからページ側への合図。BugBarkの表示をまとめて消す、または戻す */
export const TOGGLE_DISPLAY = "toggleDisplay";
/** 指摘、メンバー、設定のどれかが変わったという、background からページ側への合図 */
export const BOARD_CHANGED = "boardChanged";
