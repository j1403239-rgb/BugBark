import { describe, expect, it } from "vitest";
import { createAnnotation, findInputProblem, updateAnnotation } from "../src/core/annotation";
import { parseConfig } from "../src/core/config";
import { canModify } from "../src/core/permission";
import type { AnnotationContext } from "../src/core/types";

const context: AnnotationContext = {
  page: { origin: "https://a.example", path: "/item", query: "id=1&token=abc", hashPath: null },
  viewport: { width: 1440, height: 900 },
  browser: "Chrome 140",
  target: {
    selectors: ["#buy"],
    tag: "button",
    textHash: null,
    size: { width: 200.4, height: 48 },
    offset: { x: 0.5, y: 0.5 },
    image: null,
    siblings: [],
  },
};
const meta = { id: "x", now: "2026-12-27T00:00:00Z", branch: "main", pageKeys: { query: ["id"], hashRoute: true } };

describe("指摘の入力", () => {
  it("種類とコメントだけが必須", () => {
    expect(findInputProblem({ comment: "a" })).toContain("種類");
    expect(findInputProblem({ kind: "bug", comment: "  " })).toContain("コメント");
    expect(findInputProblem({ kind: "bug", comment: "a" })).toBeNull();
  });

  it("操作手順と期待する動きは、不具合のときだけ残す", () => {
    const input = { comment: "a", steps: "s", expected: "e" };
    expect(createAnnotation({ ...input, kind: "bug" }, context, meta)).toMatchObject({ steps: "s", expected: "e" });
    const improve = createAnnotation({ ...input, kind: "improve" }, context, meta);
    expect(improve).not.toHaveProperty("steps");
    expect(improve).not.toHaveProperty("expected");
  });

  it("不具合から別の種類に直すと、不具合用の欄が消える", () => {
    const bug = createAnnotation({ kind: "bug", comment: "a", steps: "s" }, context, meta);
    const fixed = updateAnnotation(bug, { kind: "good", comment: "b", steps: "s" }, "2026-12-28T00:00:00Z");
    expect(fixed).not.toHaveProperty("steps");
    expect(fixed).toMatchObject({ createdAt: meta.now, updatedAt: "2026-12-28T00:00:00Z", comment: "b" });
  });

  it("画面側から余分なものが届いても保存しない", () => {
    const dirty = { ...context, html: "secret", target: { ...context.target, value: "secret" } };
    const saved = JSON.stringify(createAnnotation({ kind: "good", comment: "a" }, dirty, meta));
    expect(saved).not.toContain("secret");
    expect(saved).not.toContain("token");
    expect(saved).toContain("id=1");
  });
});

describe("本人かどうか", () => {
  it("本人だけが直せる", () => {
    expect(canModify("taro", "taro")).toBe(true);
    expect(canModify("taro", "hanako")).toBe(false);
    expect(canModify("", "")).toBe(false);
  });
});

describe("設定ファイル", () => {
  it("書き間違いは、何も残さない設定として扱う", () => {
    expect(parseConfig({ pageKeys: { query: "id", hashRoute: "yes" } }).pageKeys).toEqual({ query: [], hashRoute: false });
    expect(parseConfig(null)).toEqual({ defaultBranch: "main", pageKeys: { query: [], hashRoute: false } });
  });
});
