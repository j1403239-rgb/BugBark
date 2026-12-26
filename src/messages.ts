import type {
  Annotation,
  AnnotationContext,
  AnnotationInput,
  DraftFile,
  Environment,
  PageKeys,
  PageRef,
  Point,
  Target,
} from "./core/types";

export interface Session {
  me: string;
  pageKeys: PageKeys;
}

/** ページ側から background への依頼と、その返事 */
export interface Requests {
  getSession: { args: object; result: Session };
  hash: { args: { texts: string[] }; result: string[] };
  /** そのページの下書きだけに絞ったもの */
  listDrafts: { args: { page: PageRef }; result: DraftFile };
  createDraft: { args: { input: AnnotationInput; context: AnnotationContext }; result: Annotation };
  updateDraft: {
    args: { id: string; input: AnnotationInput; targets: Target[]; environment?: Environment };
    result: Annotation;
  };
  /** 自分の指摘なら指摘と一緒に、ほかの人の指摘ならこのPCだけに保存する */
  moveBalloon: { args: { id: string; balloon: Point }; result: null };
  deleteDraft: { args: { id: string }; result: null };
  exportBackup: { args: object; result: { fileName: string; count: number; text: string } };
}

export type RequestType = keyof Requests;
export type RequestMessage = { [T in RequestType]: { type: T } & Requests[T]["args"] }[RequestType];
export type Reply = { ok: true; value: unknown } | { ok: false; error: string };

/** アイコンの画面からページ側への合図 */
export const START_PICKING = "startPicking";
