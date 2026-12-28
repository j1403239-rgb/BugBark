// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { findRanges, groupLines, joinLines } from "../src/core/text";

const box = (left: number, top: number, width: number, height = 20) => ({ left, top, width, height });
const read = (start: number, end: number, length: number) =>
  findRanges(document.querySelector("main")!, { start, end, length }).join("|");
const write = (html: string) => {
  document.body.innerHTML = `<main>${html}</main>`;
};

describe("記録した文字を探す", () => {
  beforeEach(() => write("その場所を囲んでくだいさ。すぐに直します。"));

  it("何文字目かで見つける", () => {
    expect(read(8, 12, 21)).toBe("くだいさ");
  });

  it("空白と改行の違いは無視し、太字などで分かれていても見つける", () => {
    write("\n  その場所を <b>囲んで\n  くだ</b>いさ。\n すぐに直します。");
    expect(read(8, 12, 21)).toBe("くだ|いさ");
  });

  it("指した文字が直されたら、直したあとの文字を指す", () => {
    write("その場所を囲んでください。すぐに直します。");
    expect(read(8, 12, 21)).toBe("ください");
    write("その場所を囲んで下さい。すぐに直します。");
    expect(read(8, 12, 21)).toBe("下さい");
  });

  it("指した文字が消えたり、文が大きく変わったりしたら、当てずっぽうで指さない", () => {
    write("その場所を囲んで。すぐに直します。");
    expect(read(8, 12, 21)).toBe("");
    write("まったく別の、とても長い文章に入れ替わりました。前の文とは何の関係もありません。");
    expect(read(8, 12, 21)).toBe("");
  });

  it("入力欄の文字は数えない", () => {
    write("名前<textarea>秘密の文字</textarea><span contenteditable>下書き</span>を入力");
    expect(read(2, 5, 5)).toBe("を入力");
    document.body.innerHTML = "<main contenteditable>書きかけ</main>";
    expect(read(0, 2, 4)).toBe("");
  });
});

describe("文字を囲む枠", () => {
  it("同じ行の部分はつなぎ、行が変わったら分ける", () => {
    expect(joinLines([box(0, 0, 50), box(50, 3, 30, 14), box(0, 30, 40)])).toEqual([box(0, 0, 80), box(0, 30, 40)]);
  });

  it("行の終わりと次の行の初めに分かれたら、2つの枠にする", () => {
    const lines = [box(260, 0, 40), box(0, 30, 40)];
    expect(groupLines(lines)).toEqual(lines);
  });

  it("上下に重なる行や、3行以上は、1つにまとめる", () => {
    expect(groupLines([box(100, 0, 200), box(0, 30, 150)])).toEqual([box(0, 0, 300, 50)]);
    expect(groupLines([box(260, 0, 40), box(0, 30, 300), box(0, 60, 40)])).toEqual([box(0, 0, 300, 80)]);
  });
});
