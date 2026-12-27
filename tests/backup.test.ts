import { describe, expect, it } from "vitest";
import { backupFileName, buildBackup, serializeBackup } from "../src/core/backup";
import { type Board, EMPTY_BOARD } from "../src/core/board";
import { parseConfig } from "../src/core/config";
import type { Annotation } from "../src/core/types";
import { idOf, sample } from "./samples";

const config = parseConfig({ product: "shop" });
const team = {
  relayId: "r",
  me: { id: "1", name: "太郎", admin: false },
  members: [
    { id: "1", name: "太郎", color: 0 },
    { id: "2", name: "花子", color: 1 },
  ],
  config,
};
const board = (...items: [author: string, annotation: Annotation][]): Board => ({
  ...EMPTY_BOARD,
  team,
  shared: {
    relayId: "r",
    rev: 1,
    items: Object.fromEntries(items.map(([author, annotation]) => [annotation.id, { author, annotation }])),
  },
});
const a = sample("a");
const b = sample("b");
const c = sample("c", { createdAt: "2026-12-26T00:00:00.000Z" });
/** 保存領域から読むと、項目が名前の順に並び替わる */
const sorted = <T>(value: T): T =>
  JSON.parse(JSON.stringify(value), (_, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([x], [y]) => (x < y ? -1 : 1)))
      : item,
  );

describe("バックアップ用のJSON", () => {
  it("全員分を、誰の指摘かを付けて古い順に並べる", () => {
    const { annotations } = buildBackup(board(["2", b], ["1", a], ["2", c]), config);
    expect(annotations.map(({ id, author }) => [id, author])).toEqual([
      [idOf("c"), "花子"],
      [idOf("a"), "太郎"],
      [idOf("b"), "花子"],
    ]);
  });

  it("下書きと、まだ届いていない変更は入れない", () => {
    const file = { ...board(["1", a]), drafts: [b], outbox: { [a.id]: { ...a, comment: "直した" }, [c.id]: c } };
    expect(buildBackup(file, config).annotations.map(({ comment }) => comment)).toEqual([a.comment]);
  });

  it("保存の順番や項目の並びが違っても、中身が同じなら同じ文字になる", () => {
    const text = (file: Board) => serializeBackup(buildBackup(file, config));
    const expected = text(board(["1", a], ["2", b]));
    expect(text(board(["2", b], ["1", a]))).toBe(expected);
    expect(text(sorted(board(["1", a], ["2", b])))).toBe(expected);
    expect(expected).toMatch(/\n$/);
  });

  it("製品名からファイル名を決める", () => {
    expect(backupFileName("example-shop")).toBe("bugbark-example-shop.json");
    expect(backupFileName("../My Shop/")).toBe("bugbark-My-Shop.json");
    expect(backupFileName("商品 管理")).toBe("bugbark-商品-管理.json");
    expect(backupFileName("")).toBe("bugbark.json");
  });
});
