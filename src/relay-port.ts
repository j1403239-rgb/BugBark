import { isOutdated, OUTDATED } from "./client";
import type { RelaySnapshot } from "./core/relay-status";
import type { RelayRequests, RelayRequestType } from "./sync/protocol";

export const RELAY_PORT = "relay";

/** 拡張機能の画面（アイコン、設定ページ）から background への依頼 */
export type PortRequest =
  | { id: number; type: "join"; code: string }
  /** 下書きをまとめて共有する */
  | { id: number; type: "share" }
  /** 1人分の表示を切り替える */
  | { id: number; type: "setHidden"; personId: string; hidden: boolean }
  | { id: number; type: "send"; request: RelayRequestType; args: object };

export type PortMessage =
  | { snapshot: RelaySnapshot }
  | { re: number; ok: true }
  | { re: number; ok: false; error: string };

export interface RelayPort {
  join(code: string): Promise<void>;
  share(): Promise<void>;
  setHidden(personId: string, hidden: boolean): Promise<void>;
  send<T extends RelayRequestType>(request: T, args: RelayRequests[T]["args"]): Promise<void>;
}

type Unnumbered<T> = T extends unknown ? Omit<T, "id"> : never;

/** 中継の状態を受け取り続ける。background が休止して切れたら、つなぎ直す */
export function openRelayPort(onSnapshot: (snapshot: RelaySnapshot) => void): RelayPort {
  const waiting = new Map<number, { resolve: () => void; reject: (error: Error) => void }>();
  let nextId = 1;
  let port: chrome.runtime.Port;
  const open = () => {
    port = chrome.runtime.connect({ name: RELAY_PORT });
    port.onMessage.addListener((message: PortMessage) => {
      if ("snapshot" in message) return onSnapshot(message.snapshot);
      const request = waiting.get(message.re);
      waiting.delete(message.re);
      if (message.ok) request?.resolve();
      else request?.reject(new Error(message.error));
    });
    port.onDisconnect.addListener(() => {
      for (const { reject } of waiting.values()) reject(new Error("もう一度試してください。"));
      waiting.clear();
      setTimeout(open, 300);
    });
  };
  isOutdated().then((outdated) => outdated || open());
  const ask = async (request: Unnumbered<PortRequest>) => {
    if (await isOutdated()) throw new Error(OUTDATED);
    return new Promise<void>((resolve, reject) => {
      const id = nextId++;
      waiting.set(id, { resolve, reject });
      port.postMessage({ ...request, id });
    });
  };
  return {
    join: (code) => ask({ type: "join", code }),
    share: () => ask({ type: "share" }),
    setHidden: (personId, hidden) => ask({ type: "setHidden", personId, hidden }),
    send: (request, args) => ask({ type: "send", request, args }),
  };
}
