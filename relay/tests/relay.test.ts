import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { connect as connectTcp } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { fromBase64 } from "../../src/sync/bytes";
import { type Connection, connectRelay, RefusedError } from "../../src/sync/client";
import { decodeInvite, inviteId } from "../../src/sync/invite";
import type { Credentials, Overview, RelayMessage } from "../../src/sync/protocol";
import { type Relay, startRelay } from "../src/server";
import { Store } from "../src/store";

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const findPlace = (port: number) => ({ addresses: ["127.0.0.1"], port });
const until = async <T>(check: () => T | undefined | false | null, limit = 3000): Promise<T> => {
  for (const start = Date.now(); Date.now() - start < limit; await new Promise((r) => setTimeout(r, 10))) {
    const value = check();
    if (value) return value;
  }
  throw new Error("時間内に終わりませんでした");
};

async function start(directory?: string, port = 0, silenceLimit?: number) {
  const folder = directory ?? (await mkdtemp(join(tmpdir(), "bugbark-")));
  const store = await Store.load(folder);
  const relay = await startRelay({ store, port, host: "127.0.0.1", findPlace, silenceLimit });
  let open = true;
  const stop = async () => {
    if (open) await relay.close();
    open = false;
  };
  cleanups.push(stop);
  return { folder, store, relay, stop };
}

function http(relay: Relay, method: string, path: string, body = "", headers: Record<string, string> = {}) {
  return new Promise<{ status: number; text: string }>((resolve, reject) => {
    const request = httpRequest({ host: "127.0.0.1", port: relay.port, method, path, headers }, (response) => {
      let text = "";
      response.on("data", (chunk) => (text += chunk)).on("end", () => resolve({ status: response.statusCode!, text }));
    });
    request.on("error", reject).end(body);
  });
}
const adminCode = async (relay: Relay, name = "管理者") => {
  const origin = `http://127.0.0.1:${relay.port}`;
  await http(relay, "POST", "/admin-code", JSON.stringify({ name }), { origin });
  const { members } = JSON.parse((await http(relay, "GET", "/status")).text);
  return members.find((member: { name: string }) => member.name === name).code as string;
};

async function redeem(code: string, label = "Windows / Chrome 140"): Promise<Credentials> {
  const { address, port, secret } = await decodeInvite(code);
  const place = { addresses: [address], port };
  const connection = await connectRelay({ place, kind: "invite", id: await inviteId(secret), secret });
  try {
    return await connection.request("join", { label });
  } finally {
    connection.close();
  }
}

interface Client extends Connection {
  overview: () => Overview | null;
  closed: () => boolean;
}
async function connect({ deviceId, key, place }: Credentials): Promise<Client> {
  let overview: Overview | null = null;
  let closed = false;
  const connection = await connectRelay({
    place,
    kind: "device",
    id: deviceId,
    secret: fromBase64(key),
    onPush: (message: RelayMessage) => {
      if ("push" in message && message.push === "overview") overview = message.overview;
    },
    onClose: () => {
      closed = true;
    },
  });
  cleanups.push(() => connection.close());
  return Object.assign(connection, { overview: () => overview, closed: () => closed });
}
const refusal = (promise: Promise<unknown>) =>
  promise.then(
    () => "accepted",
    (error) => (error instanceof RefusedError ? error.refusal : String(error)),
  );
const memberOf = (overview: Overview | null, name: string) => overview?.members.find((member) => member.name === name);

async function team() {
  const server = await start();
  const credentials = await redeem(await adminCode(server.relay));
  const admin = await connect(credentials);
  const invite = async (name: string) => {
    await admin.request("invite", { names: [name] });
    return until(() => memberOf(admin.overview(), name)?.invites[0]?.code);
  };
  return { ...server, admin, credentials, invite };
}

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
