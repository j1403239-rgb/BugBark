import type { Config, Site } from "./types";

/** config.json や、中継から届いた設定を読む。書き間違いは、余分なものを保存しない側に倒す */
export function parseConfig(raw: unknown): Config {
  const root = isRecord(raw) ? raw : {};
  const keys = isRecord(root.pageKeys) ? root.pageKeys : {};
  return {
    product: readText(root.product),
    defaultBranch: readText(root.defaultBranch) || "main",
    environments: list(root.environments).flatMap((item) => {
      const origin = isRecord(item) ? toOrigin(readText(item.origin)) : null;
      return isRecord(item) && origin ? [{ name: readText(item.name), origin }] : [];
    }),
    pageKeys: {
      query: [...new Set(list(keys.query).map(readText).filter(Boolean))],
      hashRoute: keys.hashRoute === true,
    },
  };
}

/** URLの、サイトを表す部分。WebページのURLでなければ null */
export function toOrigin(url: string): string | null {
  if (!URL.canParse(url)) return null;
  const { origin, protocol } = new URL(url);
  return protocol === "http:" || protocol === "https:" ? origin : null;
}

/** 設定画面の入力を読む。1行に1つ、「検証 https://staging.example.com」の形 */
export function parseSites(text: string): Site[] {
  return text.split("\n").flatMap((line) => {
    const words = line.trim().split(/\s+/);
    const url = words.pop();
    if (!url) return [];
    const origin = toOrigin(url);
    if (!origin) throw new Error(`「${line.trim()}」を読めません。最後に、http:// か https:// で始まるURLを書いてください。`);
    return [{ name: words.join(" "), origin }];
  });
}

export function formatSites(sites: Site[]): string {
  return sites.map(({ name, origin }) => `${name} ${origin}`.trim()).join("\n");
}

const readText = (value: unknown) => (typeof value === "string" ? value.trim().slice(0, 200) : "");
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
