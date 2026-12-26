import type { Reply, Requests, RequestType } from "./messages";

/** background に依頼を送る。ページ側とアイコンの画面の両方から使う */
export async function send<T extends RequestType>(
  type: T,
  args: Requests[T]["args"],
): Promise<Requests[T]["result"]> {
  // 拡張機能を入れ直すと、開いたままのページからは通信できなくなる
  if (!isConnected()) throw new Error("拡張機能が更新されました。ページを読み込み直してください。");
  const reply = (await chrome.runtime.sendMessage({ type, ...args })) as Reply | undefined;
  if (!reply) throw new Error("拡張機能から返事がありません。ページを読み込み直してください。");
  if (!reply.ok) throw new Error(reply.error);
  return reply.value as Requests[T]["result"];
}

export function isConnected(): boolean {
  return Boolean(chrome.runtime?.id);
}
