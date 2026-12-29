import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { connect as connectTcp } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decodeInvite } from "../../src/sync/invite";
import { Store } from "../src/store";
import { adminCode, connect, http, memberOf, redeem, refusal, start, team, until } from "./helpers";

describe("招待と参加", () => {
  it("管理者が招待し、招待された人が参加できる", async () => {
    const { admin, invite } = await team();
    const hanako = await redeem(await invite("花子"), "macOS / Chrome 140");
    expect(hanako.member).toMatchObject({ name: "花子", admin: false });
    await connect(hanako);
    const view = await until(() => memberOf(admin.overview(), "花子")?.devices[0]);
    expect(view).toMatchObject({ label: "macOS / Chrome 140", online: true });
  });

  it("コードは1回しか使えない", async () => {
    const { invite } = await team();
    const code = await invite("花子");
    await connect(await redeem(code));
    expect(await refusal(redeem(code))).toBe("used");
  });

  it("参加の途中で切れても、同じコードでやり直せる", async () => {
    const { invite } = await team();
    const code = await invite("花子");
    const lost = await redeem(code);
    await connect(await redeem(code));
    expect(await refusal(connect(lost))).toBe("removed");
  });

  it("取り消しと期限切れのコードは使えない", async () => {
    const { admin, invite, store } = await team();
    const revoked = await invite("花子");
    await admin.request("revokeInvite", { inviteId: memberOf(admin.overview(), "花子")!.invites[0]!.id });
    expect(await refusal(redeem(revoked))).toBe("revoked");
    const expired = await invite("次郎");
    store.state.invites.at(-1)!.expiresAt = "2020-01-01T00:00:00.000Z";
    expect(await refusal(redeem(expired))).toBe("expired");
  });

  it("まとめて招待できる。1人でも問題があれば、誰も増えない", async () => {
    const { admin } = await team();
    await admin.request("invite", { names: ["花子", " 次郎 ", ""] });
    await until(() => memberOf(admin.overview(), "次郎"));
    await expect(admin.request("invite", { names: ["三郎", "花子"] })).rejects.toThrow("すでにいます");
    await admin.request("ping", {});
    expect(memberOf(admin.overview(), "三郎")).toBeUndefined();
  });

  it("同じ人のPCを増やしても、同じ人として扱う", async () => {
    const { admin, invite } = await team();
    const first = await redeem(await invite("花子"));
    await connect(first);
    await admin.request("addDevice", { memberId: first.member.id });
    const code = await until(() => memberOf(admin.overview(), "花子")?.invites[0]?.code);
    const second = await redeem(code);
    await connect(second);
    expect(second.member.id).toBe(first.member.id);
    const overview = await until(() => (admin.overview()?.onlineDevices === 3 ? admin.overview() : null));
    expect(overview!.onlineMembers).toBe(2);
  });
});

describe("接続の状況", () => {
  it("つながった数と切れたことが、管理者の画面に届く", async () => {
    const { admin, invite } = await team();
    const hanako = await connect(await redeem(await invite("花子")));
    await until(() => admin.overview()?.onlineMembers === 2);
    hanako.close();
    await until(() => admin.overview()?.onlineMembers === 1);
    const device = memberOf(admin.overview(), "花子")!.devices[0]!;
    expect(device.online).toBe(false);
    expect(Date.now() - Date.parse(device.since)).toBeLessThan(5000);
  });

  it("何も言わずに消えたPCも、切断とみなす", async () => {
    const { relay } = await start(undefined, 0, 300);
    const client = await connect(await redeem(await adminCode(relay)));
    await until(client.closed);
    const status = JSON.parse((await http(relay, "GET", "/status")).text);
    expect(status).toMatchObject({ onlineMembers: 0, onlineDevices: 0 });
  });
});

describe("管理者だけの操作", () => {
  it("一般のメンバーには、状況も招待も渡さない", async () => {
    const { invite } = await team();
    const hanako = await connect(await redeem(await invite("花子")));
    await expect(hanako.request("invite", { names: ["x"] })).rejects.toThrow("管理者だけ");
    expect(hanako.overview()).toBeNull();
  });

  it("外したPCはすぐ切れ、つなぎ直せない。ほかの人には影響しない", async () => {
    const { admin, invite } = await team();
    const credentials = await redeem(await invite("花子"));
    const hanako = await connect(credentials);
    const jiro = await connect(await redeem(await invite("次郎")));
    await admin.request("removeDevice", { deviceId: credentials.deviceId });
    await until(hanako.closed);
    expect(await refusal(connect(credentials))).toBe("removed");
    expect(jiro.closed()).toBe(false);
    await admin.request("removeMember", { memberId: memberOf(admin.overview(), "次郎")!.id });
    await until(jiro.closed);
  });

  it("自分は外せない", async () => {
    const { admin, credentials } = await team();
    await expect(admin.request("removeDevice", { deviceId: credentials.deviceId })).rejects.toThrow("外せません");
    await expect(admin.request("removeMember", { memberId: credentials.member.id })).rejects.toThrow("外せません");
  });
});

describe("保存", () => {
  it("中継を起動し直しても、同じ鍵でつながる", async () => {
    const { folder, relay, stop, credentials } = await team();
    await stop();
    const again = await start(folder, relay.port);
    expect(again.relay.port).toBe(relay.port);
    expect(await refusal(connect(credentials))).toBe("accepted");
    expect((await stat(join(folder, "relay.json"))).mode & 0o077).toBe(0);
  });

  it("画面を開いたままのブラウザがいても、すぐに止まる", async () => {
    const { relay, stop } = await start();
    const browser = connectTcp(relay.port, "127.0.0.1").on("error", () => {});
    await new Promise((resolve) => browser.once("connect", resolve));
    const started = Date.now();
    await stop();
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("前のアドレスでつながらなければ、次の候補（PCの名前）でつなぐ", async () => {
    const { credentials } = await team();
    const place = { ...credentials.place, addresses: ["127.0.0.2", "localhost"] };
    expect((await connect({ ...credentials, place })).address).toBe("localhost");
  });

  it("使い終わった合言葉をファイルに残さない", async () => {
    const { folder, invite } = await team();
    await connect(await redeem(await invite("花子")));
    const { invites } = JSON.parse(await readFile(join(folder, "relay.json"), "utf8"));
    expect(invites.map(({ secret }: { secret: string }) => secret)).toEqual(["", ""]);
  });

  it("ファイルが壊れていたら、空で始めずに止まる", async () => {
    const folder = await mkdtemp(join(tmpdir(), "bugbark-"));
    await writeFile(join(folder, "relay.json"), "{");
    await expect(Store.load(folder)).rejects.toThrow();
  });
});

describe("中継のPCの画面", () => {
  it("ほかのWebページからは、コードを作れず、状況も見られない", async () => {
    const { relay } = await start();
    const body = JSON.stringify({ name: "x" });
    expect((await http(relay, "POST", "/admin-code", body)).status).toBe(403);
    expect((await http(relay, "POST", "/admin-code", body, { origin: "https://evil.example" })).status).toBe(403);
    expect((await http(relay, "GET", "/status", "", { host: "evil.example" })).status).toBe(404);
    expect((await http(relay, "GET", "/", "", { host: `192.168.1.20:${relay.port}` })).text).toContain("つながりました");
  });

  it("一般のメンバーのコードは出さない。管理者のコードは作り直せる", async () => {
    const { relay, invite } = await team();
    const code = await invite("花子");
    expect((await http(relay, "GET", "/status")).text).not.toContain(code);
    const first = await adminCode(relay);
    const second = await adminCode(relay);
    expect(await refusal(redeem(first))).toBe("revoked");
    expect((await redeem(second)).member.admin).toBe(true);
  });

  it("暗号化されていない依頼には答えない", async () => {
    const { relay } = await start();
    const socket = new WebSocket(`ws://127.0.0.1:${relay.port}/`);
    let closed = false;
    socket.onclose = () => (closed = true);
    socket.onopen = () => socket.send(JSON.stringify({ id: 1, type: "invite", names: ["x"] }));
    await until(() => closed);
  });
});

describe("Dockerで動かしたとき", () => {
  const startInContainer = async () => {
    const server = await start(undefined, 0, undefined, 0);
    const admin = { ...server.relay, port: server.relay.adminPort! };
    const post = (path: string, body: object) =>
      http(admin, "POST", path, JSON.stringify(body), { origin: `http://127.0.0.1:${admin.port}` });
    return { ...server, admin, post };
  };

  it("みんながつなぐポートでは、このPCから開いても管理者の画面を出さない", async () => {
    const { relay } = await startInContainer();
    const host = `localhost:${relay.port}`;
    expect((await http(relay, "GET", "/", "", { host })).text).toContain("つながりました");
    expect((await http(relay, "GET", "/status", "", { host })).status).toBe(404);
    for (const path of ["/admin-code", "/address"]) {
      expect((await http(relay, "POST", path, "{}", { host, origin: `http://${host}` })).status).toBe(404);
    }
  });

  it("管理者の画面も、別サイトの名前やほかのWebページからは使えない", async () => {
    const { admin } = await startInContainer();
    const body = JSON.stringify({ address: "192.168.1.10" });
    expect((await http(admin, "GET", "/status", "", { host: "evil.example" })).status).toBe(404);
    expect((await http(admin, "GET", "/status", "", { host: "localhost.evil.example:47801" })).status).toBe(404);
    expect((await http(admin, "POST", "/address", body)).status).toBe(403);
    expect((await http(admin, "POST", "/address", body, { origin: "https://evil.example" })).status).toBe(403);
  });

  it("アドレスを入れるまでコードを作れず、入れたアドレスがコードに入る。起動し直しても残る", async () => {
    const { relay, admin, post, folder } = await startInContainer();
    expect((await post("/admin-code", { name: "管理者" })).status).toBe(400);
    for (const address of ["", "0.0.0.0", "relay.local", "192.168.1"]) {
      expect((await post("/address", { address })).status).toBe(400);
    }
    expect((await post("/address", { address: " 192.168.1.10 " })).status).toBe(200);
    const { address, port } = await decodeInvite(await adminCode(admin));
    expect({ address, port }).toEqual({ address: "192.168.1.10", port: relay.port });
    expect((await Store.load(folder)).state.address).toBe("192.168.1.10");
  });

  it("入れたアドレスで参加でき、次からも同じアドレスでつながる", async () => {
    const { relay, admin, post } = await startInContainer();
    await post("/address", { address: "127.0.0.1" });
    const credentials = await redeem(await adminCode(admin));
    expect(credentials.place).toEqual({ addresses: ["127.0.0.1"], port: relay.port });
    expect(await refusal(connect(credentials))).toBe("accepted");
  });

  it("ふつうに入れた中継では、アドレスを変えられない", async () => {
    const { relay } = await start();
    const origin = `http://127.0.0.1:${relay.port}`;
    expect((await http(relay, "POST", "/address", JSON.stringify({ address: "10.0.0.1" }), { origin })).status).toBe(404);
  });
});
