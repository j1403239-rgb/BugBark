import { describe, expect, it } from "vitest";
import { backupFileName, buildBackup, serializeBackup } from "../src/core/backup";
import type { Annotation, DraftFile } from "../src/core/types";

const annotation = (id: string, createdAt: string) => ({ id, createdAt, kind: "bug", comment: id }) as Annotation;
const file = (...annotations: Annotation[]): DraftFile => ({ schemaVersion: 1, author: "taro", annotations });
const a = annotation("a", "2026-12-27T00:00:00Z");
const b = annotation("b", "2026-12-27T00:00:00Z");
const c = annotation("c", "2026-12-26T00:00:00Z");

describe("バックアップ用のJSON", () => {
  it("誰の指摘かを1件ずつに付け、古い順に並べる", () => {
    const { annotations } = buildBackup(file(b, a, c), "shop");
    expect(annotations.map(({ id, author }) => `${id}:${author}`)).toEqual(["c:taro", "a:taro", "b:taro"]);
  });

  it("保存の順番が違っても、中身が同じなら同じ文字になる", () => {
    const text = (f: DraftFile) => serializeBackup(buildBackup(f, "shop"));
    expect(text(file(a, b, c))).toBe(text(file(c, b, a)));
    expect(text(file(a))).toMatch(/\n$/);
  });

  it("製品名からファイル名を決める", () => {
    expect(backupFileName("example-shop")).toBe("bugbark-example-shop.json");
    expect(backupFileName("../My Shop/")).toBe("bugbark-My-Shop.json");
    expect(backupFileName("")).toBe("bugbark.json");
  });
});
