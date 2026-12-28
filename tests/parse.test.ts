import { describe, expect, it } from "vitest";
import { nextTime } from "../src/core/annotation";
import { formatSites, parseConfig, parseSites } from "../src/core/config";
import { parseAnnotation } from "../src/core/parse";
import { sample, target } from "./samples";

const keys = { query: ["id"], hashRoute: true };
const area = { x: -0.1, y: 0, width: 1.2, height: 1 };
const text = { start: 8, end: 12, length: 21, margin: { left: 0.1, top: 0.1, right: 0.1, bottom: -0.2 } };

describe("届いた指摘の検査", () => {
  it("正しい形なら、そのまま通す", () => {
    const annotation = sample("a", {
      steps: "押す",
      balloon: { x: 1, y: -2 },
      targets: [{ ...target, area, text, image: { srcHash: null, naturalSize: { width: 1, height: 2 } } }],
    });
    expect(parseAnnotation(annotation, keys)).toEqual(annotation);
  });

  it("決めていない項目と、URLの余分な部分を落とす", () => {
    const dirty = {
      ...sample("a", { page: { origin: "https://a.example", path: "/x?token=SECRET", query: "id=1&t=SECRET", hashPath: "/access_token=SECRET" } }),
      html: "SECRET",
      targets: [{ ...target, value: "SECRET" }],
    };
    const text = JSON.stringify(parseAnnotation(dirty, keys));
    expect(text).not.toContain("SECRET");
  });

  it.each([
    ["番号", { id: "__proto__" }],
    ["種類", { kind: "x" }],
    ["コメント", { comment: " " }],
    ["長さ", { comment: "a".repeat(10_001) }],
    ["日時", { updatedAt: "きのう" }],
    ["ページ", { page: { origin: "javascript:alert(1)", path: "/", query: null, hashPath: null } }],
    ["要素", { targets: [] }],
    ["生の文字", { targets: [{ ...target, textHash: "山田太郎" }] }],
    ["文字の番号", { targets: [{ ...target, text: { ...text, start: "山田太郎" } }] }],
    ["数", { balloon: { x: "1", y: 0 } }],
  ])("%sがおかしいものは断る", (_, changes) => {
    expect(() => parseAnnotation({ ...sample("a"), ...changes }, keys)).toThrow();
  });
});

describe("直した日時", () => {
  it("時計が遅れているPCで直しても、前より新しくなる", () => {
    expect(nextTime("2026-12-27T10:00:00.000Z", new Date("2026-12-27T09:00:00Z"))).toBe("2026-12-27T10:00:00.001Z");
    expect(nextTime("2026-12-27T10:00:00.000Z", new Date("2026-12-27T11:00:00Z"))).toBe("2026-12-27T11:00:00.000Z");
  });
});

describe("チームの設定", () => {
  it("サイトの一覧を、入力の形と行き来できる", () => {
    const sites = parseSites("手元 http://localhost:3000/cart?x=1\n\n  https://a.example ");
    expect(sites).toEqual([
      { name: "手元", origin: "http://localhost:3000" },
      { name: "", origin: "https://a.example" },
    ]);
    expect(parseSites(formatSites(sites))).toEqual(sites);
    expect(() => parseSites("検証 staging.example.com")).toThrow("検証 staging.example.com");
  });

  it("おかしな項目は取り除く", () => {
    const config = parseConfig({ environments: [{ origin: "file:///x" }, 1], pageKeys: { query: ["id", "id", 3, ""] } });
    expect(config).toEqual({
      product: "",
      defaultBranch: "main",
      environments: [],
      pageKeys: { query: ["id"], hashRoute: false },
    });
  });
});
