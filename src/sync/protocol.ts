import type { Annotation, Config, Person } from "../core/types";

export const DEFAULT_PORT = 47800;

/** 1回に送れる大きさ（バイト） */
export const MAX_MESSAGE = 8 * 1024 * 1024;

/**
 * 指摘の形の版。項目を足したら上げる。
 * 古い中継は知らない項目を捨ててしまうので、そのまま送らず、中継を新しくしてもらう。
 */
export const FORMAT = 2;

/** この間隔で合図を送り合い、つながっていることを確かめる。拡張機能が休止しないためにも要る */
export const PING_INTERVAL = 20_000;
/** これだけ何も届かなければ、切れたとみなす */
export const SILENCE_LIMIT = 50_000;

export interface MemberInfo {
  id: string;
  name: string;
  admin: boolean;
}

/** 中継の場所。変わることがあるので、つながるたびに新しいものを受け取る */
export interface RelayPlace {
  addresses: string[];
  port: number;
}

export interface Credentials {
  deviceId: string;
  /** このPC専用の鍵（base64） */
  key: string;
  member: MemberInfo;
  place: RelayPlace;
}

export interface DeviceView {
  id: string;
  /** 例: "Windows / Chrome 140" */
  label: string;
  online: boolean;
  /** 接続中なら、つながった日時。切れていれば、最後につながっていた日時 */
  since: string;
}

export interface InviteView {
  id: string;
  /** 期限切れなら null */
  code: string | null;
  expiresAt: string;
}

export interface MemberView extends MemberInfo {
  devices: DeviceView[];
  invites: InviteView[];
}

/** 管理画面に出す、接続の状況 */
export interface Overview {
  onlineMembers: number;
  onlineDevices: number;
  members: MemberView[];
}

/** 全員に配る、チームの情報 */
export interface Team {
  /** 中継を作り直すと変わる番号 */
  relayId: string;
  /** 外れた人も、過去の指摘に名前を出すために含める */
  members: Person[];
  config: Config;
}

/** 誰の指摘か。author はメンバーの番号 */
export interface SharedItem {
  author: string;
  annotation: Annotation;
}

/** 前に受け取ったところから、今までに変わった分 */
export interface Changes {
  relayId: string;
  /** ここまで受け取った、という印。つなぎ直したときに伝えると、続きだけが届く */
  rev: number;
  /** true なら、差分ではなく全部。手元のものは捨てて置き換える */
  full: boolean;
  items: SharedItem[];
  deleted: string[];
}

/** 自分の指摘の追加と変更、消した指摘の番号 */
export interface Post {
  annotations: Annotation[];
  deleted: string[];
}

/** 中継が受け付けなかった指摘 */
export interface Rejection {
  id: string;
  reason: string;
}

/** 拡張機能から中継への依頼と、その返事 */
export interface RelayRequests {
  join: { args: { label: string }; result: Credentials };
  ping: { args: object; result: null };
  /** 変わった分を受け取り始める */
  sync: { args: { relayId: string | null; rev: number }; result: null };
  post: { args: Post; result: { rejected: Rejection[] } };
  setConfig: { args: { config: Config }; result: null };
  invite: { args: { names: string[] }; result: null };
  addDevice: { args: { memberId: string }; result: null };
  revokeInvite: { args: { inviteId: string }; result: null };
  removeDevice: { args: { deviceId: string }; result: null };
  removeMember: { args: { memberId: string }; result: null };
}

export type RelayRequestType = keyof RelayRequests;
export type RelayRequest = {
  [T in RelayRequestType]: { id: number; type: T } & RelayRequests[T]["args"];
}[RelayRequestType];

export type RelayMessage =
  | { re: number; ok: true; value: unknown }
  | { re: number; ok: false; error: string }
  | { push: "welcome"; member: MemberInfo; place: RelayPlace; team: Team; format: number }
  | { push: "team"; team: Team }
  | { push: "changes"; changes: Changes }
  | { push: "overview"; overview: Overview };

/** つなぐ前に断られた理由 */
export type Refusal = "unknown" | "used" | "expired" | "revoked" | "removed" | "busy";

export const REFUSALS: Record<Refusal, string> = {
  unknown: "この中継では使えない招待コードです。管理者に、新しいコードを出してもらってください。",
  used: "この招待コードは使用済みです。自分で使った覚えがなければ、すぐ管理者に伝えてください。",
  expired: "この招待コードは期限切れです。管理者に、新しいコードを出してもらってください。",
  revoked: "この招待コードは取り消されています。管理者に、新しいコードを出してもらってください。",
  removed: "このPCは、中継に登録されていません。管理者が外したか、中継が新しくなっています。新しい招待コードで参加してください。",
  busy: "中継が混み合っています。少し待ってから、もう一度試してください。",
};
