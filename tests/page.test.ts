import { describe, expect, it } from "vitest";
import { isSamePage, toCleanLink, toPageRef } from "../src/core/page";

const keys = { query: ["id"], hashRoute: true };
const none = { query: [], hashRoute: false };
const clean = (href: string, k = keys) => toCleanLink(toPageRef(`https://a.example${href}`, k));

describe("クリーンリンク", () => {
  it.each([
    ["/item?id=1&token=abc&utm_source=x", "/item?id=1"],
    ["/#/cart?token=abc", "/#/cart"],
    ["/#/item?token=abc&id=2", "/#/item?id=2"],
    ["/cart#section", "/cart"],
    ["/cart#access_token=abc", "/cart"],
    ["/#/access_token=abc", "/"],
    ["/#/access_token%3Dabc", "/"],
    ["/#/cb&access_token=abc", "/#/cb"],
    ["/#/cart#access_token=abc", "/#/cart"],
  ])("%s は %s になる", (href, expected) => {
    expect(clean(href)).toBe(`https://a.example${expected}`);
  });

  it("設定がなければ「?」以降と「#」以降をすべて捨てる", () => {
    expect(clean("/item?id=1#/cart", none)).toBe("https://a.example/item");
  });

  it("URLに埋め込まれたユーザー名とパスワードを残さない", () => {
    expect(toCleanLink(toPageRef("https://taro:secret@a.example/x", keys))).toBe("https://a.example/x");
  });

  it("残した項目まで同じときだけ、同じページとみなす", () => {
    const at = (href: string) => toPageRef(`https://a.example${href}`, keys);
    const isSame = (a: string, b: string) => isSamePage(at(a), at(b), { environments: [] });
    expect(isSame("/item?id=1&t=1", "/item?t=2&id=1")).toBe(true);
    expect(isSame("/item?id=1", "/item?id=2")).toBe(false);
    expect(isSame("/item?id=1", "/item")).toBe(false);
    expect(isSame("/#/a", "/#/b")).toBe(false);
  });
});
