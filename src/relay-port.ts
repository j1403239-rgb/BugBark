import type { RelaySnapshot } from "./core/relay-status";
import type { RelayRequests, RelayRequestType } from "./sync/protocol";

export const RELAY_PORT = "relay";

/** 設定ページから background への依頼 */
export type PortRequest =
  | { id: number; type: "join"; code: string }
  | { id: number; type: "send"; request: RelayRequestType; args: object };

export type PortMessage =
  | { snapshot: RelaySnapshot }
  | { re: number; ok: true }
  | { re: number; ok: false; error: string };

export interface RelayPort {
  join(code: string): Promise<void>;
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
  open();
  const ask = (request: Unnumbered<PortRequest>) =>
    new Promise<void>((resolve, reject) => {
      const id = nextId++;
      waiting.set(id, { resolve, reject });
      port.postMessage({ ...request, id });
    });
  return {
    join: (code) => ask({ type: "join", code }),
    send: (request, args) => ask({ type: "send", request, args }),
  };
}
