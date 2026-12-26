import type { Hasher } from "../core/types";
import type { Reply, Requests, RequestType } from "../messages";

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

const CACHE_LIMIT = 1000;
const cache = new Map<string, string>();

/**
 * httpのページではブラウザのハッシュ機能が使えないので、background で計算する。
 * 同じ文字を何度も送らないよう、結果はこのページを開いている間だけ覚えておく。
 */
export const hash: Hasher = async (texts) => {
  const unknown = [...new Set(texts)].filter((text) => !cache.has(text));
  const found = new Map<string, string>();
  if (unknown.length > 0) {
    const hashes = await send("hash", { texts: unknown });
    unknown.forEach((text, i) => found.set(text, hashes[i]!));
  }
  const result = texts.map((text) => found.get(text) ?? cache.get(text)!);
  if (cache.size + found.size > CACHE_LIMIT) cache.clear();
  for (const [text, value] of found) cache.set(text, value);
  return result;
};
