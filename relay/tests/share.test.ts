import { chmod, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { nextTime } from "../../src/core/annotation";
import { parseConfig } from "../../src/core/config";
import type { Annotation } from "../../src/core/types";
import { type Changes, FORMAT } from "../../src/sync/protocol";
import { sample } from "../../tests/samples";
import { Store } from "../src/store";
import { type Client, connect, redeem, start, team, until } from "./helpers";

const FROM_START = { relayId: null, rev: 0 };
const changesOf = (client: Client): Changes[] =>
  client.pushes.flatMap((message) => (message.push === "changes" ? [message.changes] : []));
/** 届いた変更を順に重ねた、今の中身 */
function contents(client: Client): Record<string, string> {
  const items = new Map<string, string>();
  for (const { full, items: changed, deleted } of changesOf(client)) {
    if (full) items.clear();
    for (const { annotation } of changed) items.set(annotation.id, annotation.comment);
    for (const id of deleted) items.delete(id);
  }
  return Object.fromEntries(items);
}
const edit = (annotation: Annotation, comment: string): Annotation => ({
  ...annotation,
  comment,
  updatedAt: nextTime(annotation.updatedAt, new Date(annotation.updatedAt)),
});
const share = (client: Client, ...annotations: Annotation[]) => client.request("post", { annotations, deleted: [] });
const [a, b, c] = [sample("a"), sample("b"), sample("c")];

async function pair() {
  const base = await team();
  const credentials = await redeem(await base.invite("花子"));
  const hanako = await connect(credentials);
  await base.admin.request("sync", FROM_START);
  await hanako.request("sync", FROM_START);
  return { ...base, hanako, hanakoCredentials: credentials };
}

describe("指摘の共有", () => {
  it("まとめて送ったものが、全員に1回で届く", async () => {
    const { admin, hanako, credentials } = await pair();
    const before = changesOf(hanako).length;
    expect(await share(admin, a, b, c)).toEqual({ rejected: [] });
    await until(() => changesOf(hanako).length > before);
    const [arrived, ...more] = changesOf(hanako).slice(before);
    expect(more).toEqual([]);
    expect(arrived!.items).toHaveLength(3);
    expect(arrived!.items[0]).toEqual({ author: credentials.member.id, annotation: a });
    expect(contents(admin)).toEqual(contents(hanako));
  });

  it("2人が同時に送っても、両方残る", async () => {
    const { admin, hanako } = await pair();
    await Promise.all([share(admin, a), share(hanako, b)]);
    await until(() => Object.keys(contents(admin)).length === 2 && Object.keys(contents(hanako)).length === 2);
  });

  it("名前と、人ごとに違う色が全員に届く", async () => {
    const { hanako } = await pair();
    const welcome = hanako.pushes.find((message) => message.push === "welcome")!;
    const { members } = welcome.team;
    expect(welcome.format).toBe(FORMAT);
    expect(members.map(({ name }) => name)).toEqual(["管理者", "花子"]);
    expect(new Set(members.map(({ color }) => color)).size).toBe(2);
  });

  it("本人は直せて消せる。ほかの人が送ってきても受け付けない", async () => {
    const { admin, hanako } = await pair();
    await share(admin, a, b);
    const { rejected } = await share(hanako, edit(a, "乗っ取り"));
    expect(rejected).toMatchObject([{ id: a.id, reason: expect.stringContaining("ほかの人") }]);
    expect((await hanako.request("post", { annotations: [], deleted: [b.id, "__proto__"] })).rejected).toHaveLength(1);
    await share(admin, edit(a, "直した"));
    await admin.request("post", { annotations: [], deleted: [b.id] });
    await until(() => contents(hanako)[a.id] === "直した" && !(b.id in contents(hanako)));
  });

  it("送り直しても増えず、古い内容や消したものは戻らない", async () => {
    const { admin, hanako } = await pair();
    const newer = edit(a, "新しい");
    await share(admin, a, b);
    await share(admin, newer);
    await admin.request("post", { annotations: [], deleted: [b.id] });
    expect(await share(admin, a, b)).toEqual({ rejected: [] });
    await hanako.request("ping", {});
    expect(contents(hanako)).toEqual({ [a.id]: "新しい" });
  });

  it("形のおかしいものだけを断り、URLの余分な部分は保存しない", async () => {
    const { admin, folder } = await pair();
    const dirty = { ...b, page: { ...b.page, query: "token=SECRET" }, html: "SECRET" };
    const { rejected } = await share(admin, { ...a, targets: [] }, dirty);
    expect(rejected.map(({ id }) => id)).toEqual([a.id]);
    const file = await readFile(join(folder, "relay.json"), "utf8");
    expect(file).toContain(b.id);
    expect(file).not.toContain("SECRET");
  });
});

describe("中継のPCに保存できないとき", () => {
  it("届いたことにせず、直ってから送り直すと全員に届く", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { admin, hanako, folder } = await pair();
    await chmod(folder, 0o500);
    try {
      await expect(share(admin, a)).rejects.toThrow("保存できませんでした");
    } finally {
      await chmod(folder, 0o700);
    }
    expect(contents(hanako)).toEqual({});
    await share(admin, a);
    await until(() => a.id in contents(hanako));
    expect(await readFile(join(folder, "relay.json"), "utf8")).toContain(a.id);
    vi.restoreAllMocks();
  });
});

describe("つなぎ直したとき", () => {
  it("抜けていた分だけが届く。消えたことも伝わる", async () => {
    const { admin, hanako, hanakoCredentials } = await pair();
    await share(admin, a, b);
    await until(() => Object.keys(contents(hanako)).length === 2);
    const { relayId, rev } = changesOf(hanako).at(-1)!;
    hanako.close();
    await until(hanako.closed);
    await share(admin, c);
    await admin.request("post", { annotations: [], deleted: [a.id] });

    const again = await connect(hanakoCredentials);
    await again.request("sync", { relayId, rev });
    expect(changesOf(again)).toEqual([expect.objectContaining({ full: false, deleted: [a.id] })]);
    expect(changesOf(again)[0]!.items.map(({ annotation }) => annotation.id)).toEqual([c.id]);
  });

  it("何も変わっていなければ、何も届かない", async () => {
    const { admin, hanako, hanakoCredentials } = await pair();
    await share(admin, a);
    const { relayId, rev } = await until(() => changesOf(hanako).at(-1));
    const again = await connect(hanakoCredentials);
    await again.request("sync", { relayId, rev: Math.max(rev, changesOf(admin).at(-1)!.rev) });
    expect(changesOf(again)).toEqual([]);
  });

  it("別の中継の続きを求められたら、全部を送る", async () => {
    const { admin, hanakoCredentials } = await pair();
    await share(admin, a);
    const again = await connect(hanakoCredentials);
    await again.request("sync", { relayId: "別の中継", rev: 5 });
    expect(changesOf(again)).toMatchObject([{ full: true, items: [{ annotation: a }] }]);
  });

  it("中継を起動し直しても、指摘と続きの番号が残る", async () => {
    const { admin, folder, relay, stop, credentials } = await pair();
    await share(admin, a);
    const { relayId, rev } = changesOf(admin).at(-1)!;
    await stop();
    await start(folder, relay.port);
    const again = await connect(credentials);
    await again.request("sync", { relayId, rev });
    expect(changesOf(again)).toEqual([]);
    await share(again, b);
    expect(contents(again)).toEqual({ [b.id]: b.comment });
    expect(changesOf(again)[0]!.rev).toBeGreaterThan(rev);
  });
});

describe("チームの設定", () => {
  const config = parseConfig({ product: "店", pageKeys: { query: ["id"] } });

  it("管理者が変えると、全員に届く。一般のメンバーは変えられない", async () => {
    const { admin, hanako } = await pair();
    await expect(hanako.request("setConfig", { config })).rejects.toThrow("管理者だけ");
    await admin.request("setConfig", { config });
    await until(() => hanako.pushes.some((message) => message.push === "team" && message.team.config.product === "店"));
  });

  it("残す項目を外すと、保存済みの指摘からも消える", async () => {
    const { admin, hanako, folder } = await pair();
    await admin.request("setConfig", { config });
    await share(admin, { ...a, page: { ...a.page, query: "id=77" } }, b);
    await admin.request("setConfig", { config: { ...config, pageKeys: { query: [], hashRoute: false } } });
    const last = await until(() => changesOf(hanako).find(({ items }) => items.length === 1));
    expect(last.items[0]!.annotation).toEqual(a);
    expect(await readFile(join(folder, "relay.json"), "utf8")).not.toContain("id=77");
  });
});

describe("前の版のデータ", () => {
  it("指摘の共有ができる前の中継のデータを引き継ぐ", async () => {
    const folder = await mkdtemp(join(tmpdir(), "bugbark-"));
    const member = { id: "1", name: "太郎", admin: true, removed: false };
    const old = { schemaVersion: 1, members: [member, { ...member, id: "2", name: "花子" }], devices: [], invites: [] };
    await writeFile(join(folder, "relay.json"), JSON.stringify(old));
    const { state } = await Store.load(folder);
    expect(state.members.map(({ color }) => color)).toEqual([0, 1]);
    // 番号が起動のたびに変わると、全員が受け取り直しになる
    expect((await Store.load(folder)).state.id).toBe(state.id);
  });
});
