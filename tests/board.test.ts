import { describe, expect, it } from "vitest";
import {
  addDraft,
  type Board,
  EMPTY_BOARD,
  findMine,
  listFor,
  moveView,
  peopleOn,
  receiveChanges,
  receiveTeam,
  removeMine,
  replaceMine,
  setHidden,
  setItemsHidden,
  settle,
  shareDrafts,
  summarize,
} from "../src/core/board";
import { parseConfig } from "../src/core/config";
import type { Annotation } from "../src/core/types";
import type { Changes } from "../src/sync/protocol";
import { idOf, sample } from "./samples";

const config = parseConfig({ pageKeys: { query: ["id"] } });
const members = [
  { id: "taro", name: "太郎", color: 0 },
  { id: "hanako", name: "花子", color: 1 },
];
const team = (relayId = "r1", me = "taro") => ({
  relayId,
  members,
  config,
  me: { id: me, name: members.find(({ id }) => id === me)!.name, admin: false },
});
const joined = receiveTeam(EMPTY_BOARD, team());
const changes = (items: [string, Annotation][], rest: Partial<Changes> = {}): Changes => ({
  relayId: "r1",
  rev: 10,
  full: false,
  items: items.map(([author, annotation]) => ({ author, annotation })),
  deleted: [],
  ...rest,
});
const { page } = sample("a");
const shown = (board: Board) =>
  listFor(board, page, config)
    .filter(({ hidden }) => !hidden)
    .map(({ annotation, stage, author }) => `${annotation.id[0]}:${author.name}:${stage}`);
const [a, b, c] = [sample("a"), sample("b"), sample("c")];
const withBoth = receiveChanges(joined, changes([["taro", a], ["hanako", b]]));

describe("共有するまで", () => {
  it("参加していなくても下書きは書けるが、共有はできない", () => {
    const board = addDraft(EMPTY_BOARD, a);
    expect(listFor(board, page, config)[0]).toMatchObject({ stage: "draft", mine: true, canShare: false });
    expect(() => shareDrafts(board)).toThrow("参加");
  });

  it("共有すると、下書きがまとめて送信待ちになり、届くと共有済みになる", () => {
    const waiting = shareDrafts(addDraft(addDraft(joined, a), c));
    expect(waiting.drafts).toEqual([]);
    expect(shown(waiting)).toEqual(["a:太郎:waiting", "c:太郎:waiting"]);
    const arrived = receiveChanges(waiting, changes([["taro", a], ["taro", c]]));
    expect(shown(settle(arrived, waiting.outbox, []))).toEqual(["a:太郎:shared", "c:太郎:shared"]);
  });

  it("1件だけ共有すると、ほかの下書きは残る", () => {
    const board = addDraft(addDraft(joined, a), c);
    expect(listFor(board, page, config).map(({ canShare }) => canShare)).toEqual([true, true]);
    const waiting = shareDrafts(board, c.id);
    expect(shown(waiting)).toEqual(["a:太郎:draft", "c:太郎:waiting"]);
    expect(listFor(waiting, page, config).map(({ canShare }) => canShare)).toEqual([true, false]);
    // 古い画面からもう一度押されても、送り直さない
    expect(shareDrafts(waiting, c.id)).toBe(waiting);
  });

  it("共有するときに、チームの設定で残すと決めた部分だけにする", () => {
    const draft = sample("a", { page: { ...page, query: "id=1&token=x" } });
    const { outbox } = shareDrafts(addDraft(joined, draft));
    expect(outbox[a.id]!.page.query).toBe("id=1");
  });

  it("自分の表示をOFFにしていても、新しく書くと見えるようになる", () => {
    const board = addDraft(setHidden(joined, "taro", true), a);
    expect(shown(board)).toEqual(["a:太郎:draft"]);
  });
});

describe("共有したあと", () => {
  it("自分の指摘は直せて消せる。ほかの人の指摘はできない", () => {
    const edited = replaceMine(withBoth, { ...a, comment: "直した" });
    expect(findMine(edited, a.id).comment).toBe("直した");
    expect(edited.shared).toBe(withBoth.shared);
    expect(shown(removeMine(edited, a.id))).toEqual(["b:花子:shared"]);
    expect(() => replaceMine(withBoth, { ...b, comment: "x" })).toThrow("ほかの人");
    expect(() => removeMine(withBoth, b.id)).toThrow("ほかの人");
    expect(() => findMine(removeMine(withBoth, a.id), a.id)).toThrow("消されています");
  });

  it("送っている間に直した分は、送信待ちに残す", () => {
    const first = replaceMine(withBoth, { ...a, comment: "1回目" });
    const second = replaceMine(first, { ...a, comment: "2回目" });
    expect(settle(second, first.outbox, []).outbox[a.id]!.comment).toBe("2回目");
    expect(settle(first, first.outbox, []).outbox).toEqual({});
  });

  it("中継が受け付けなかったものは、内容を失わないよう下書きに戻す", () => {
    const waiting = shareDrafts(addDraft(joined, c));
    const board = settle(waiting, waiting.outbox, [{ id: c.id, reason: "x" }]);
    expect(shown(board)).toEqual(["c:太郎:draft"]);
    expect(board.outbox).toEqual({});
  });

  it("ほかの人の吹き出しは、このPCでの見え方だけが変わる", () => {
    const board = moveView(withBoth, b.id, { x: 5.4, y: 6 });
    expect(listFor(board, page, config)[1]!.annotation.balloon).toEqual({ x: 5, y: 6 });
    expect(board.shared).toBe(withBoth.shared);
    expect(board.outbox).toEqual({});
    expect(receiveChanges(board, changes([], { deleted: [b.id] })).balloons).toEqual({});
  });
});

describe("中継から受け取る", () => {
  it("変わった分だけを重ね、全部届いたときは置き換える", () => {
    const next = receiveChanges(withBoth, changes([["hanako", c]], { rev: 11, deleted: [a.id] }));
    expect(shown(next)).toEqual(["b:花子:shared", "c:花子:shared"]);
    expect(next.shared.rev).toBe(11);
    expect(shown(receiveChanges(next, changes([["taro", a]], { full: true })))).toEqual(["a:太郎:shared"]);
  });

  it("別の中継の知らせは混ぜない", () => {
    expect(receiveChanges(withBoth, changes([["taro", c]], { relayId: "r2" }))).toBe(withBoth);
  });

  it("同じ知らせが届いても、何も変えない", () => {
    expect(receiveTeam(joined, JSON.parse(JSON.stringify(team())))).toBe(joined);
  });

  it("別の中継に参加し直したら、送信待ちを勝手に送らず下書きに戻す", () => {
    const waiting = shareDrafts(addDraft(removeMine(withBoth, a.id), c));
    const moved = receiveTeam(waiting, team("r2"));
    expect(shown(moved)).toEqual(["c:太郎:draft"]);
    expect(moved.outbox).toEqual({});
    expect(moved.shared).toEqual({ relayId: "r2", rev: 0, items: {} });
  });

  it("同じ中継に別の人として参加し直しても、受け取った指摘は残る", () => {
    const changed = receiveTeam(shareDrafts(addDraft(withBoth, c)), team("r1", "hanako"));
    expect(shown(changed)).toEqual(["a:太郎:shared", "b:花子:shared", "c:花子:draft"]);
    expect(findMine(changed, b.id)).toEqual(b);
  });

  it("前の人の名前で共有した指摘を直している途中でも、二重には出さない", () => {
    const edited = replaceMine(withBoth, { ...a, comment: "直した" });
    expect(shown(receiveTeam(edited, team("r1", "hanako")))).toEqual(["a:太郎:shared", "b:花子:shared"]);
    const moved = receiveTeam(edited, team("r2"));
    const restored = receiveChanges(moved, changes([["taro", a]], { relayId: "r2", full: true }));
    expect(shown(restored)).toEqual(["a:太郎:draft"]);
  });
});

describe("表示の切り替え", () => {
  it("OFFにした人の分だけが消え、戻せる", () => {
    const board = setHidden(withBoth, "hanako", true);
    expect(shown(board)).toEqual(["a:太郎:shared"]);
    expect(summarize(board).people.map(({ name, hidden }) => [name, hidden])).toEqual([["太郎", false], ["花子", true]]);
    expect(shown(setHidden(board, "hanako", false))).toHaveLength(2);
  });

  it("切り替える一覧には、そのページに指摘のある人だけを、OFFの人も含めて出す", () => {
    const names = (board: Board, path = page.path) =>
      peopleOn(board, { ...page, path }, config).map(({ name }) => name);
    expect(names(setHidden(withBoth, "hanako", true))).toEqual(["太郎", "花子"]);
    expect(names(withBoth, "/other")).toEqual([]);
    expect(names(addDraft(EMPTY_BOARD, a))).toEqual([]);
  });

  describe("1件ずつの切り替え", () => {
    const three = receiveChanges(joined, changes([["taro", a], ["hanako", b], ["hanako", c]]));

    it("選んだものだけが消え、同じ人のほかの指摘は残る", () => {
      const board = setItemsHidden(three, [b.id], true);
      expect(shown(board)).toEqual(["a:太郎:shared", "c:花子:shared"]);
      expect(setItemsHidden(board, [b.id], false).itemHidden).toEqual({});
    });

    it("人をOFFにしたまま、1件だけ出せる", () => {
      const board = setItemsHidden(setHidden(three, "hanako", true), [c.id], false);
      expect(shown(board)).toEqual(["a:太郎:shared", "c:花子:shared"]);
      // あとから届いた分は、人ごとの設定に従う
      const more = receiveChanges(board, changes([["hanako", sample("d")]], { rev: 11 }));
      expect(shown(more)).toEqual(["a:太郎:shared", "c:花子:shared"]);
    });

    it("人ごとに切り替えると、その人の指摘がすべてそろう。ほかの人の分は変わらない", () => {
      const board = setItemsHidden(three, [a.id, b.id], true);
      expect(shown(setHidden(board, "hanako", false))).toEqual(["b:花子:shared", "c:花子:shared"]);
      expect(shown(setHidden(board, "hanako", true))).toEqual([]);
    });

    it("消えた指摘の分は、覚えておかない", () => {
      const board = setItemsHidden(addDraft(three, sample("d")), [b.id, idOf("d")], true);
      expect(receiveChanges(board, changes([], { deleted: [b.id] })).itemHidden).toEqual({ [idOf("d")]: true });
      expect(setItemsHidden(three, ["unknown"], true).itemHidden).toEqual({});
    });

    it("下書きを隠してから共有しても、隠れたまま", () => {
      const waiting = shareDrafts(setItemsHidden(addDraft(joined, c), [c.id], true));
      expect(shown(waiting)).toEqual([]);
      const arrived = settle(receiveChanges(waiting, changes([["taro", c]])), waiting.outbox, []);
      expect(shown(arrived)).toEqual([]);
    });
  });

  it("設定した環境どうしなら、場所が違っても同じページの指摘を出す", () => {
    const local = { ...page, origin: "http://localhost:3000" };
    const both = parseConfig({ environments: [{ origin: "https://a.example/" }, { origin: "http://localhost:3000" }] });
    expect(listFor(withBoth, local, config)).toEqual([]);
    expect(listFor(withBoth, local, both)).toHaveLength(2);
    expect(listFor(withBoth, { ...local, path: "/other" }, both)).toEqual([]);
  });

  it("件数を数える", () => {
    const board = addDraft(removeMine(withBoth, a.id), c);
    expect(summarize(board)).toMatchObject({ drafts: 1, waiting: 1, shared: 2 });
    expect(idOf("c")).toBe(c.id);
  });
});
