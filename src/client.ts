import type { Reply, Requests, RequestType } from "./messages";

declare const __VERSION__: string;

export const OUTDATED = "BugBarkが新しくなりました。BugBarkのアイコンを押して、更新してください。";

let checking: Promise<boolean> | undefined;

/** ファイルは新しいのに、Chromeの中では前の版が動いたままか。入れ替えてから更新するまでの間に起きる */
export function isOutdated(): Promise<boolean> {
  checking ??= findOutdated();
  return checking;
}

async function findOutdated(): Promise<boolean> {
  if (chrome.runtime.getManifest().version !== __VERSION__) return true;
  // 番号だけが新しくなり、background は前の版のまま動いていることもある
  try {
    const reply = (await chrome.runtime.sendMessage({ type: "getVersion" })) as Reply | undefined;
    return !reply?.ok || reply.value !== __VERSION__;
  } catch {
    return false; // つながらないだけなら、このあとの依頼のほうで伝える
  }
}

/** background に依頼を送る。ページ側とアイコンの画面の両方から使う */
export async function send<T extends RequestType>(
  type: T,
  args: Requests[T]["args"],
): Promise<Requests[T]["result"]> {
  // 拡張機能を入れ直すと、開いたままのページからは通信できなくなる
  if (!isConnected()) throw new Error("拡張機能が更新されました。ページを読み込み直してください。");
  if (await isOutdated()) throw new Error(OUTDATED);
  const reply = (await chrome.runtime.sendMessage({ type, ...args })) as Reply | undefined;
  if (!reply) throw new Error("拡張機能から返事がありません。ページを読み込み直してください。");
  if (!reply.ok) throw new Error(reply.error);
  return reply.value as Requests[T]["result"];
}

export function isConnected(): boolean {
  return Boolean(chrome.runtime?.id);
}
