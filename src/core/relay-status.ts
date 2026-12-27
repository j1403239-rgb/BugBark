import type { MemberInfo, Overview } from "../sync/protocol";
import type { Sharing } from "./board";

/** このPCと中継の、今の関係 */
export type RelayStatus =
  | { state: "none" }
  | { state: "connecting" | "online" | "offline"; member: MemberInfo; url: string }
  | { state: "removed"; member: MemberInfo; reason: string };

export interface RelaySnapshot {
  status: RelayStatus;
  /** 管理者が接続中のときだけ届く */
  overview: Overview | null;
  sharing: Sharing;
  /** 共有できなかった理由 */
  problem: string | null;
}

export function describeStatus(status: RelayStatus): string {
  switch (status.state) {
    case "none":
      return "まだチームに参加していません。";
    case "connecting":
      return `${status.member.name}: 中継につないでいます…`;
    case "online":
      return `${status.member.name}: 中継に接続中`;
    case "offline":
      return `${status.member.name}: 中継につながっていません（自動でつなぎ直します）`;
    case "removed":
      return status.reason;
  }
}

/** つながらないときに、使う人が自分で確かめられること（F-36） */
export function unreachableHelp(os: string | null): string[] {
  return [
    "中継を入れたPCが起動しているか",
    "このPCが、中継のPCと同じネットワーク（Wi-Fiなど）につながっているか",
    ...(os === "macOS"
      ? ["Macの「システム設定 > プライバシーとセキュリティ > ローカルネットワーク」で、Chromeがオンになっているか"]
      : []),
  ];
}

/** 例: 「3分前」 */
export function formatAgo(iso: string, now: Date): string {
  const minutes = Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return "たった今";
  if (minutes < 60) return `${minutes}分前`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)}時間前`;
  return `${Math.floor(minutes / (60 * 24))}日前`;
}
