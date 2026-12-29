/** bug: 不具合 / improve: 改善してほしい / good: 良い点 */
export type Kind = "bug" | "improve" | "good";

export interface Size {
  width: number;
  height: number;
}

/** 左上を0、右下を1とした割合 */
export interface Ratio {
  x: number;
  y: number;
}

/** 画面の上の位置（px） */
export interface Point {
  x: number;
  y: number;
}

/** ドラッグで囲んだ範囲。要素に対する割合で、要素からはみ出した分は0未満や1より大きくなる */
export interface Area extends Ratio, Size {}

/** クリーンリンク。query と hashPath には、設定で残すと決めた部分だけが入る */
export interface PageRef {
  origin: string;
  path: string;
  query: string | null;
  hashPath: string | null;
}

/** URLの「?」以降と「#」以降のうち、ページの区別のために残すもの */
export interface PageKeys {
  query: string[];
  hashRoute: boolean;
}

/** 対象の要素、またはその祖先1つ分の「前後に何があるか」 */
export interface SiblingLevel {
  /** 0 が対象の要素、1 がその親 */
  depth: number;
  index: number;
  count: number;
  /** 兄弟の中に同じ文字のものがあるときは、見分けに使えないので null */
  selfHash: string | null;
  prevHash: string | null;
  nextHash: string | null;
}

export interface ImageInfo {
  srcHash: string | null;
  naturalSize: Size;
}

/** 指した文字が、要素の中の何文字目から何文字目か。数えるだけで、文字そのものは保存しない */
export interface TextRange {
  start: number;
  /** この番号の手前まで */
  end: number;
  /** 指したときの、要素全体の文字数。文字が増えたり減ったりしたことを見分ける */
  length: number;
  /** 文字の端から枠までの間。文字の高さを1とする */
  margin: { left: number; top: number; right: number; bottom: number };
}

export interface Target {
  /** 確かな順。" > " を含むものは、並び順に頼った手がかり */
  selectors: string[];
  tag: string;
  textHash: string | null;
  size: Size;
  /** 画像のときは、枠ではなく画像そのものの中の位置 */
  offset: Ratio;
  /** 囲まずに、1点を指したときは null */
  area: Area | null;
  /** 文字を指していなければ null */
  text: TextRange | null;
  image: ImageInfo | null;
  siblings: SiblingLevel[];
  /** size を測ったときの画面。大きさの変化は、同じ条件のときだけ比べる */
  measured: { viewportWidth: number; os: string | null };
}

/** 要素の中の、どこを指しているか */
export type Place = Pick<Target, "offset" | "area" | "text">;

export interface AnnotationInput {
  kind: Kind;
  comment: string;
  steps?: string;
  expected?: string;
}

export interface Environment {
  viewport: Size;
  browser: string;
  /** 記録していなかったころの下書きでは null */
  os: string | null;
}

export interface AnnotationContext extends Environment {
  page: PageRef;
  /** 選んだ順。まとめて指摘するときは2つ以上になる */
  targets: Target[];
}

export interface Annotation extends AnnotationInput, AnnotationContext {
  id: string;
  createdAt: string;
  updatedAt: string;
  branch: string;
  /** 指した場所の中心から見た、吹き出しの左上（px）。動かしていなければ null で、自動で置く */
  balloon: Point | null;
}

/** 指摘した人。color は、色の並び（core/colors.ts）の番号 */
export interface Person {
  id: string;
  name: string;
  color: number;
}

/** draft: 下書き / waiting: 共有したが、中継にまだ届いていない / shared: 共有済み */
export type Stage = "draft" | "waiting" | "shared";

/** 画面に出す1件の指摘 */
export interface Posted {
  annotation: Annotation;
  author: Person;
  stage: Stage;
  /** 自分の指摘か。直す、消すのは本人だけ（F-06） */
  mine: boolean;
  /** 吹き出しに「共有する」を出すか。参加するまでは、下書きでも出さない */
  canShare: boolean;
  /** このPCで表示をOFFにしているか（F-07） */
  hidden: boolean;
}

/** 指摘のある人と、このPCで表示をOFFにしているか（F-07） */
export interface PersonView extends Person {
  hidden: boolean;
}

/** 同じ製品を動かしている場所。例: 手元の開発環境、検証環境 */
export interface Site {
  name: string;
  origin: string;
}

export interface Config {
  product: string;
  defaultBranch: string;
  environments: Site[];
  pageKeys: PageKeys;
}

export type Resolution =
  | { status: "found"; element: Element }
  | { status: "notFound" | "ambiguous" };

export type Hasher = (texts: string[]) => Promise<string[]>;
