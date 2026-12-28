// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { describeTarget, readText } from "../src/core/fingerprint";
import { resolveTarget } from "../src/core/resolve";
import { buildSelectors } from "../src/core/selectors";
import type { Target } from "../src/core/types";

// 元の文字が見えるままにして、読んではいけない文字が混ざれば必ず気づけるようにする
const hash = async (texts: string[]) => texts.map((text) => `hash(${text})`);
const $ = (selector: string) => document.querySelector(selector)!;
const pin = (element: Element) =>
  describeTarget(
    element,
    { offset: { x: 0.5, y: 0.5 }, area: null, text: null },
    { width: 1, height: 1 },
    { viewportWidth: 1000, os: "Windows" },
    hash,
  );
const resolve = async (target: Target) => {
  const result = await resolveTarget(target, document, hash);
  return result.status === "found" ? result.element : result.status;
};
const row = (name: string) =>
  `<tr><td>${name}</td><td>1</td><td><button>編集</button><button>削除</button></td></tr>`;

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("手がかり", () => {
  it("目印、近くの目印からの道順、bodyからの道順の順に並べる", () => {
    document.body.innerHTML = `<main id="cart"><form><button>戻る</button><button data-testid="buy">購入</button></form></main>`;
    expect(buildSelectors($("[data-testid]"))).toEqual([
      '[data-testid="buy"]',
      "#cart > form:nth-of-type(1) > button:nth-of-type(2)",
      "body > main:nth-of-type(1) > form:nth-of-type(1) > button:nth-of-type(2)",
    ]);
  });

  it.each([":r1:", "radix-3", "input-48213", "taro@example.com", "a1b2c3d4e5"])(
    "自動生成らしいidや個人情報らしいid（%s）を使わない",
    (id) => {
      document.body.innerHTML = `<p></p>`;
      $("p").id = id;
      expect(buildSelectors($("p"))).toEqual(["body > p:nth-of-type(1)"]);
    },
  );
});

describe("保存しない文字", () => {
  it("入力欄の文字は読まない", () => {
    document.body.innerHTML = `<form>ログイン<input value="secret1"><textarea>secret2</textarea>
      <div contenteditable="true">secret3</div><select><option>secret4</option></select></form>`;
    expect(readText($("form"))).toBe("ログイン");
    expect(readText($("[contenteditable]"))).toBeNull();
    expect(readText($("textarea"))).toBeNull();
  });

  it("入力欄を対象にしても、値がどこにも残らない", async () => {
    document.body.innerHTML = `<form><input type="password" name="pw" placeholder="secret0" value="secret1"></form>`;
    ($("input") as HTMLInputElement).value = "secret2";
    const target = await pin($("input"));
    expect(JSON.stringify(target)).not.toContain("secret");
    expect(await resolve(target)).toBe($("input"));
  });
});

describe("要素を探す", () => {
  it("読み込み直しても同じ要素に戻る", async () => {
    const html = `<table><tbody>${row("りんご")}${row("みかん")}${row("ぶどう")}</tbody></table>`;
    document.body.innerHTML = html;
    const target = await pin($("tr:nth-child(2) button:nth-child(2)"));
    document.body.innerHTML = html;
    expect(await resolve(target)).toBe($("tr:nth-child(2) button:nth-child(2)"));
  });

  it("目印があれば、場所が動いても見つける", async () => {
    document.body.innerHTML = `<div><button data-testid="buy">購入</button></div>`;
    const target = await pin($("button"));
    document.body.innerHTML = `<p>お知らせ</p><section><button>別</button><button data-testid="buy">買う</button></section>`;
    expect(await resolve(target)).toBe($("[data-testid]"));
  });

  it("目印のあるボタンが消えたら、繰り上がった隣には出さない", async () => {
    document.body.innerHTML = `<div><button data-testid="buy">購入</button><button>戻る</button></div>`;
    const target = await pin($("button"));
    $("button").remove();
    expect(await resolve(target)).toBe("ambiguous");
  });

  it("目印のないボタンが消えたときも、隣には出さない", async () => {
    document.body.innerHTML = `<div><button>購入</button><button>戻る</button><button>共有</button></div>`;
    const target = await pin($("button"));
    $("button").remove();
    expect(await resolve(target)).toBe("ambiguous");
  });

  it("目印がなくても、文字だけが変わったのなら同じ要素とみなす", async () => {
    document.body.innerHTML = `<div><button>購入</button><button>戻る</button></div>`;
    const target = await pin($("button"));
    $("button").textContent = "買う";
    expect(await resolve(target)).toBe($("button"));
  });

  it("表の行が消えたら、次の行の同じボタンには出さない", async () => {
    for (const names of [["りんご", "みかん"], ["りんご", "みかん", "ぶどう"]]) {
      document.body.innerHTML = `<table><tbody>${names.map(row).join("")}</tbody></table>`;
      const target = await pin($("tr button:nth-child(2)"));
      $("tr").remove();
      expect(await resolve(target)).toBe("ambiguous");
    }
  });

  it("1行だけの表の中身が入れ替わったら出さない", async () => {
    document.body.innerHTML = `<table><tbody>${row("りんご")}</tbody></table>`;
    const target = await pin($("button"));
    document.body.innerHTML = `<table><tbody>${row("みかん")}</tbody></table>`;
    expect(await resolve(target)).toBe("ambiguous");
  });

  it("中身のないアイコンが並ぶ中で1つ消えたら出さない", async () => {
    document.body.innerHTML = `<div><button></button><button></button><button></button></div>`;
    const target = await pin($("button"));
    $("button").remove();
    expect(await resolve(target)).toBe("ambiguous");
  });

  it("行が増えても、ほかの行が変わっても、元の行に出す", async () => {
    document.body.innerHTML = `<table><tbody>${row("りんご")}${row("みかん")}</tbody></table>`;
    const target = await pin($("tr button"));
    document.body.innerHTML = `<table><tbody>${row("りんご")}${row("いちご")}${row("ぶどう")}</tbody></table>`;
    expect(await resolve(target)).toBe($("tr button"));
  });

  it("BugBark自身の要素が増えても、数に入れない", async () => {
    document.body.innerHTML = `<dialog><p>説明</p><button>はい</button></dialog>`;
    const target = await pin($("button"));
    $("dialog").append(document.createElement("bugbark-root"));
    $("button").textContent = "OK";
    expect(await resolve(target)).toBe($("button"));
    expect((await pin($("button"))).siblings.map(({ count }) => count)).toEqual(target.siblings.map(({ count }) => count));
  });

  it("要素がなければ notFound", async () => {
    document.body.innerHTML = `<div><button>購入</button></div>`;
    const target = await pin($("button"));
    $("button").remove();
    expect(await resolve(target)).toBe("notFound");
  });

  it("画像の配信元や「?」以降は残さない", async () => {
    document.body.innerHTML = `<img src="https://cdn.example/a.png?sig=secret">`;
    const target = await pin($("img"));
    expect(target.image?.srcHash).toBe("hash(/a.png)");
  });
});
