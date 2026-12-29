import { randomUUID } from "node:crypto";
import { isIPv4 } from "node:net";
import { COLORS } from "../../src/core/colors";
import { parseConfig } from "../../src/core/config";
import type { Annotation, Config } from "../../src/core/types";
import { fromBase64, randomBytes, toBase64 } from "../../src/sync/bytes";
import { encodeInvite, inviteId, newInviteSecret } from "../../src/sync/invite";
import type { MemberInfo, Overview, Refusal, RelayPlace, Team } from "../../src/sync/protocol";

/** 使われないまま、この日数がたった招待コードは無効にする */
export const INVITE_DAYS = 7;
/** 使用済みや取り消しの記録を残す日数。古いコードを入れた人に、理由を伝えるため */
const HISTORY_DAYS = 90;
const DAY = 24 * 60 * 60 * 1000;

interface Member extends MemberInfo {
  /** 色の番号（F-05） */
  color: number;
  /** 外した人も、過去の指摘に名前を出すために残す */
  removed: boolean;
}

interface Device {
  id: string;
  memberId: string;
  label: string;
  /** 外したPCでは空にする */
  key: string;
  lastSeenAt: string;
}

interface Invite {
  id: string;
  memberId: string;
  /** 使い終わったら空にする */
  secret: string;
  status: "pending" | "used" | "revoked";
  expiresAt: string;
}

export interface StoredAnnotation {
  author: string;
  /** 最後に変わったときの通し番号 */
  rev: number;
  /** 消した指摘は null。つながっていなかったPCに、消えたことを伝えるために番号だけ残す */
  annotation: Annotation | null;
}

export interface RelayState {
  schemaVersion: 1;
  /** 中継を作り直したことに、拡張機能が気づくための番号 */
  id: string;
  /** 指摘が変わるたびに増える通し番号 */
  rev: number;
  config: Config;
  members: Member[];
  devices: Device[];
  invites: Invite[];
  annotations: Record<string, StoredAnnotation>;
  /** ほかのPCからつなぐアドレス。コンテナの中からは分からないので、Dockerで動かすときだけ、人が入れる */
  address?: string;
}

/** 保存したデータを読む。前の版で作ったものには、足りない項目を補う */
export function openState(stored: Partial<RelayState> = {}): RelayState {
  const state: RelayState = {
    schemaVersion: 1,
    id: randomUUID(),
    rev: 0,
    config: parseConfig({}),
    members: [],
    devices: [],
    invites: [],
    annotations: {},
    ...stored,
  };
  for (const member of state.members) member.color ??= freeColor(state.members);
  return state;
}

/** 今いる人の間で、いちばん使われていない色 */
function freeColor(members: Member[]): number {
  const used = COLORS.map((_, color) => members.filter((member) => !member.removed && member.color === color).length);
  return used.indexOf(Math.min(...used));
}

export function setAddress(state: RelayState, text: string): void {
  const address = text.trim();
  if (!isIPv4(address) || address === "0.0.0.0") {
    throw new Error("192.168.1.10 のような、数字4つのアドレスを入れてください。");
  }
  state.address = address;
}

export const toInfo = ({ id, name, admin }: Member): MemberInfo => ({ id, name, admin });

export const toTeam = ({ id, members, config }: RelayState): Team => ({
  relayId: id,
  members: members.map((member) => ({ id: member.id, name: member.name, color: member.color })),
  config,
});

export function findMember(state: RelayState, id: string): Member {
  const member = state.members.find((item) => item.id === id && !item.removed);
  if (!member) throw new Error("このメンバーは、すでに外されています。");
  return member;
}

export function addMember(state: RelayState, name: string, admin = false): Member {
  const trimmed = name.trim().replace(/\s+/g, " ");
  if (!trimmed) throw new Error("名前を入れてください。");
  if (trimmed.length > 40) throw new Error("名前は40文字までにしてください。");
  if (state.members.some((member) => !member.removed && member.name === trimmed)) {
    throw new Error(`「${trimmed}」さんは、すでにいます。PCを増やすときは「PCを追加」を使ってください。`);
  }
  const member: Member = { id: randomUUID(), name: trimmed, admin, color: freeColor(state.members), removed: false };
  state.members.push(member);
  return member;
}

export async function addInvite(state: RelayState, memberId: string, now: Date): Promise<Invite> {
  findMember(state, memberId);
  const oldest = new Date(now.getTime() - HISTORY_DAYS * DAY).toISOString();
  state.invites = state.invites.filter(({ expiresAt }) => expiresAt > oldest);
  const secret = newInviteSecret();
  const invite: Invite = {
    id: await inviteId(secret),
    memberId,
    secret: toBase64(secret),
    status: "pending",
    expiresAt: new Date(now.getTime() + INVITE_DAYS * DAY).toISOString(),
  };
  state.invites.push(invite);
  return invite;
}

export function revokeInvite(state: RelayState, id: string): void {
  const invite = state.invites.find((item) => item.id === id);
  if (invite?.status !== "pending") throw new Error("この招待コードは、もう使えない状態です。");
  invite.status = "revoked";
  invite.secret = "";
  // 一度も参加していない人は、一覧に残しても意味がない
  const { memberId } = invite;
  const isUsed =
    state.devices.some((device) => device.memberId === memberId) ||
    state.invites.some((item) => item.memberId === memberId && item.status === "pending");
  if (!isUsed) state.members = state.members.filter((member) => member.id !== memberId);
}

export function removeDevice(state: RelayState, id: string): void {
  const device = state.devices.find((item) => item.id === id && item.key);
  if (!device) throw new Error("このPCは、すでに外されています。");
  device.key = "";
}

export function removeMember(state: RelayState, id: string): void {
  findMember(state, id).removed = true;
  for (const device of state.devices) if (device.memberId === id) device.key = "";
  for (const invite of state.invites) {
    if (invite.memberId !== id || invite.status !== "pending") continue;
    invite.status = "revoked";
    invite.secret = "";
  }
}

/** 招待の合言葉か、PCごとの鍵を探す。使えないときは理由を返す */
export function findSecret(
  state: RelayState,
  kind: "invite" | "device",
  id: string,
  now: Date,
): { secret: ReturnType<typeof fromBase64> } | { refusal: Refusal } {
  if (kind === "device") {
    const device = state.devices.find((item) => item.id === id);
    return device?.key ? { secret: fromBase64(device.key) } : { refusal: "removed" };
  }
  const invite = state.invites.find((item) => item.id === id);
  if (!invite) return { refusal: "unknown" };
  if (invite.status !== "pending") return { refusal: invite.status };
  if (invite.expiresAt <= now.toISOString()) return { refusal: "expired" };
  return { secret: fromBase64(invite.secret) };
}

export function createDevice(memberId: string, label: string, now: Date): Device {
  return {
    id: randomUUID(),
    memberId,
    label: label.slice(0, 80),
    key: toBase64(randomBytes(32)),
    lastSeenAt: now.toISOString(),
  };
}

/** 招待を使い終わりにして、PCを登録する */
export function acceptDevice(state: RelayState, id: string, device: Device): void {
  const invite = state.invites.find((item) => item.id === id);
  if (invite?.status !== "pending") throw new Error("この招待コードは使えません。");
  invite.status = "used";
  invite.secret = "";
  state.devices.push(device);
}

/** 管理画面に出す、メンバーと接続の状況。connected は、PCの番号と、つながった日時 */
export async function buildOverview(
  state: RelayState,
  connected: ReadonlyMap<string, string>,
  place: RelayPlace,
  now: Date,
): Promise<Overview> {
  const address = place.addresses[0] ?? "127.0.0.1";
  const members = await Promise.all(
    state.members
      .filter(({ removed }) => !removed)
      .map(async (member) => ({
        ...toInfo(member),
        devices: state.devices
          .filter(({ memberId, key }) => memberId === member.id && key)
          .map(({ id, label, lastSeenAt }) => ({
            id,
            label,
            online: connected.has(id),
            since: connected.get(id) ?? lastSeenAt,
          })),
        invites: await Promise.all(
          state.invites
            .filter(({ memberId, status }) => memberId === member.id && status === "pending")
            .map(async ({ id, secret, expiresAt }) => ({
              id,
              expiresAt,
              code:
                expiresAt > now.toISOString()
                  ? await encodeInvite({ address, port: place.port, secret: fromBase64(secret) })
                  : null,
            })),
        ),
      })),
  );
  const online = members.map(({ devices }) => devices.filter((device) => device.online).length);
  return {
    onlineMembers: online.filter((count) => count > 0).length,
    onlineDevices: online.reduce((sum, count) => sum + count, 0),
    members,
  };
}
