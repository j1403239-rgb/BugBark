import type { Config } from "./types";

/** config.json を読む。書き間違いは、余分なものを保存しない側に倒す */
export function parseConfig(raw: unknown): Config {
  const root = isRecord(raw) ? raw : {};
  const keys = isRecord(root.pageKeys) ? root.pageKeys : {};
  return {
    product: typeof root.product === "string" ? root.product : "",
    defaultBranch:
      typeof root.defaultBranch === "string" && root.defaultBranch ? root.defaultBranch : "main",
    pageKeys: {
      query: Array.isArray(keys.query)
        ? keys.query.filter((name): name is string => typeof name === "string" && name !== "")
        : [],
      hashRoute: keys.hashRoute === true,
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
