import { send } from "../client";
import type { Hasher } from "../core/types";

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
