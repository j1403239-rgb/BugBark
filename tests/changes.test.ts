// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { detectChanges } from "../src/core/changes";
import { describeTarget } from "../src/core/fingerprint";
import { describeWidthGap } from "../src/core/width";

const hash = async (texts: string[]) => texts.map((text) => `hash(${text})`);
const $ = (selector: string) => document.querySelector(selector)!;
const size = { width: 200, height: 48 };
const windows = { viewportWidth: 1440, os: "Windows" };
const pin = (element: Element, measured: { viewportWidth: number; os: string | null } = windows) =>
  describeTarget(element, { offset: { x: 0.5, y: 0.5 }, area: null, text: null }, size, measured, hash);

beforeEach(() => {
  document.body.innerHTML = `<button>購入</button><img src="/a.png?sig=1">`;
});

describe("変更あり", () => {
  it("何も変わっていなければ、何も出さない", async () => {
    const target = await pin($("button"));
    expect(await detectChanges($("button"), target, { size, ...windows }, hash)).toEqual([]);
  });

  it("文字の変化に気づく", async () => {
    const target = await pin($("button"));
    $("button").textContent = "買う";
    expect(await detectChanges($("button"), target, { size, ...windows }, hash)).toEqual(["text"]);
  });

  it("入力欄に文字を入れても、変化とみなさない", async () => {
    document.body.innerHTML = `<label>名前<input></label>`;
    const target = await pin($("label"));
    ($("input") as HTMLInputElement).value = "太郎";
    expect(await detectChanges($("label"), target, { size, ...windows }, hash)).toEqual([]);
  });

  it("大きさは、目に見えて変わったときだけ気づく", async () => {
    const target = await pin($("button"));
    const check = (width: number, height: number) =>
      detectChanges($("button"), target, { size: { width, height }, ...windows }, hash);
    expect(await check(210, 50)).toEqual([]);
    expect(await check(200, 72)).toEqual(["size"]);
    expect(await check(120, 48)).toEqual(["size"]);
  });

  it("OSか画面幅が違うときは、大きさの違いだけでは印を付けない（A-21）", async () => {
    const target = await pin($("button"));
    const wide = { width: 260, height: 48 };
    for (const now of [
      { viewportWidth: 1440, os: "macOS" },
      { viewportWidth: 1100, os: "Windows" },
    ]) {
      expect(await detectChanges($("button"), target, { size: wide, ...now }, hash)).toEqual([]);
    }
    const old = await pin($("button"), { viewportWidth: 1440, os: null });
    expect(await detectChanges($("button"), old, { size: wide, ...windows }, hash)).toEqual([]);
    $("button").textContent = "買う";
    const mac = { size: wide, viewportWidth: 1440, os: "macOS" };
    expect(await detectChanges($("button"), target, mac, hash)).toEqual(["text"]);
  });

  it("画像の差し替えに気づく。「?」以降だけの違いは無視する", async () => {
    const image = $("img") as HTMLImageElement;
    const target = await pin(image);
    image.setAttribute("src", "/a.png?sig=2");
    expect(await detectChanges(image, target, { size, ...windows }, hash)).toEqual([]);
    image.setAttribute("src", "/b.png");
    expect(await detectChanges(image, target, { size, ...windows }, hash)).toContain("image");
  });
});

describe("画面幅の違い", () => {
  it("大きく違うときだけ、元の幅を伝える", () => {
    expect(describeWidthGap(390, 1440)).toBe("スマホ幅（390px）での指摘");
    expect(describeWidthGap(820, 1440)).toBe("タブレット幅（820px）での指摘");
    expect(describeWidthGap(1920, 390)).toBe("PC幅（1920px）での指摘");
    expect(describeWidthGap(1440, 1300)).toBeNull();
    expect(describeWidthGap(590, 610)).toBeNull();
  });
});
