import type { Config, PageKeys, PageRef } from "./types";

function keepQuery(params: URLSearchParams, names: string[]): string | null {
  const kept = new URLSearchParams();
  for (const name of [...new Set(names)].sort()) {
    for (const value of params.getAll(name)) kept.append(name, value);
  }
  return kept.toString() || null;
}

function keepHashRoute(hash: string, keys: PageKeys): string | null {
  if (!keys.hashRoute || !hash.startsWith("#/")) return null;
  const [, route = "", query = ""] = /^#([^?#&;]*)(?:\?([^#]*))?/.exec(hash) ?? [];
  // "#/access_token=..." のような形は、画面の区別ではなくログイン用の情報とみなす
  if (/=|%3d/i.test(route)) return null;
  const kept = keepQuery(new URLSearchParams(query), keys.query);
  return kept ? `${route}?${kept}` : route;
}

/** URLから、保存してよい部分だけを取り出す */
export function toPageRef(href: string, keys: PageKeys): PageRef {
  const url = new URL(href);
  return {
    origin: url.origin,
    path: url.pathname,
    query: keepQuery(url.searchParams, keys.query),
    hashPath: keepHashRoute(url.hash, keys),
  };
}

export function toCleanLink(page: PageRef): string {
  const query = page.query ? `?${page.query}` : "";
  const hash = page.hashPath ? `#${page.hashPath}` : "";
  return `${page.origin}${page.path}${query}${hash}`;
}

/** 残すと決めた部分だけに絞り直す */
export function cleanPage(page: PageRef, keys: PageKeys): PageRef {
  return toPageRef(toCleanLink(page), keys);
}

/** 設定した環境どうし（手元と検証環境など）は、場所が違っても同じページとして扱う */
export function isSamePage(a: PageRef, b: PageRef, { environments }: Pick<Config, "environments">): boolean {
  const isKnown = (page: PageRef) => environments.some(({ origin }) => origin === page.origin);
  if (a.origin !== b.origin && !(isKnown(a) && isKnown(b))) return false;
  return toCleanLink({ ...a, origin: "" }) === toCleanLink({ ...b, origin: "" });
}
