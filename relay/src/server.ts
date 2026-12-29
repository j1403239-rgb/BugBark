import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { type WebSocket, WebSocketServer } from "ws";
import { type Channel, createEphemeral, createQueue, type Hello, openChannel } from "../../src/sync/channel";
import {
  FORMAT,
  MAX_MESSAGE,
  type Overview,
  type Refusal,
  type RelayMessage,
  type RelayPlace,
  type RelayRequest,
  SILENCE_LIMIT,
} from "../../src/sync/protocol";
import { changeConfig, changesSince, postAnnotations } from "./annotations";
import { LOCAL_PAGE, REMOTE_PAGE } from "./page";
import {
  acceptDevice,
  addInvite,
  addMember,
  buildOverview,
  createDevice,
  findMember,
  findSecret,
  removeDevice,
  removeMember,
  revokeInvite,
  setAddress,
  toInfo,
  toTeam,
} from "./state";
import type { Store } from "./store";

const MAX_CONNECTIONS = 300;
/** 最初の挨拶の大きさ。まだ相手が分からないので、短いものだけを受け取る */
const MAX_HELLO = 2000;
const HELLO_TIMEOUT = 10_000;

interface Peer {
  socket: WebSocket;
  deviceId: string;
  memberId: string;
  since: string;
  /** どこまで変更を送ったか。受け取り始めるまでは undefined、最初から全部送るときは null */
  sent?: number | null;
  send: (message: RelayMessage) => void;
}

export interface Relay {
  port: number;
  adminPort: number | undefined;
  close: () => Promise<void>;
}

interface RelayOptions {
  store: Store;
  port: number;
  host?: string;
  findPlace: (port: number) => RelayPlace;
  /**
   * 管理者の画面を出す、別のポート。Dockerで動かすときに使う。
   * コンテナの中からは、どのPCから開かれたのかも、ほかのPCからつなぐアドレスも分からない。
   * そのため、このポートをこのPCだけに開くことで守り、アドレスは画面で入れてもらう。
   */
  adminPort?: number;
  /** テストで短くする */
  silenceLimit?: number;
}

export async function startRelay(options: RelayOptions): Promise<Relay> {
  const { store, adminPort, silenceLimit = SILENCE_LIMIT } = options;
  const inContainer = adminPort !== undefined;
  const { state } = store;
  const peers = new Set<Peer>();
  /** 鍵を渡したが、その鍵ではまだつながってきていないPC。途中で切れても、招待コードを使い直せる */
  const joining = new Map<string, { device: ReturnType<typeof createDevice>; inviteId: string }>();
  let port = options.port;

  const place = (): RelayPlace =>
    inContainer ? { addresses: state.address ? [state.address] : [], port } : options.findPlace(port);
  const connectedDevices = () => {
    const connected = new Map<string, string>();
    for (const { deviceId, since } of peers) {
      const known = connected.get(deviceId);
      if (!known || since < known) connected.set(deviceId, since);
    }
    return connected;
  };
  const overview = (): Promise<Overview> => buildOverview(state, connectedDevices(), place(), new Date());
  const isAdmin = (memberId: string) => state.members.some(({ id, admin, removed }) => id === memberId && admin && !removed);

  /** 接続や招待が変わるたびに、管理者の画面へ送る */
  async function announce(): Promise<void> {
    const admins = [...peers].filter(({ memberId }) => isAdmin(memberId));
    if (admins.length === 0) return;
    const message = { push: "overview" as const, overview: await overview() };
    for (const { send } of admins) send(message);
  }

  /** まだ送っていない変更を、受け取り始めている全員に送る */
  function sendChanges(): void {
    for (const peer of peers) {
      if (peer.sent === undefined || peer.sent === state.rev) continue;
      peer.send({ push: "changes", changes: changesSince(state, peer.sent) });
      peer.sent = state.rev;
    }
  }

  /** 外したPCとの接続を、その場で切る */
  function disconnectRemoved(): void {
    for (const peer of peers) {
      if (state.devices.some(({ id, key }) => id === peer.deviceId && key)) continue;
      peer.socket.close(4001, "removed");
    }
  }

  async function saveAndAnnounce(): Promise<null> {
    await store.save();
    disconnectRemoved();
    for (const { send } of peers) send({ push: "team", team: toTeam(state) });
    await announce();
    return null;
  }

  async function handleMember(peer: Peer, request: RelayRequest): Promise<unknown> {
    switch (request.type) {
      case "sync":
        // 別の中継の続きや、知らない番号の続きを求められたら、最初から送る
        peer.sent = request.relayId === state.id && request.rev > 0 && request.rev <= state.rev ? request.rev : null;
        sendChanges();
        return null;
      case "post": {
        const { id } = findMember(state, peer.memberId);
        const rejected = postAnnotations(state, id, request, new Date());
        // 送り直しで変更がなくても、前回の保存に失敗しているかもしれないので、必ず保存する
        await store.save();
        sendChanges();
        return { rejected };
      }
      default:
        return handleAdmin(peer, request);
    }
  }

  async function handleAdmin(peer: Peer, request: RelayRequest): Promise<unknown> {
    if (!isAdmin(peer.memberId)) throw new Error("この操作は、管理者だけができます。");
    switch (request.type) {
      case "invite": {
        const names = request.names.filter((name) => name.trim());
        if (names.length === 0) throw new Error("招待する人の名前を入れてください。");
        // 1人でも名前に問題があれば、誰も登録しない
        const trial = structuredClone(state);
        for (const name of names) addMember(trial, name);
        for (const name of names) await addInvite(state, addMember(state, name).id, new Date());
        return saveAndAnnounce();
      }
      case "addDevice":
        await addInvite(state, request.memberId, new Date());
        return saveAndAnnounce();
      case "revokeInvite":
        revokeInvite(state, request.inviteId);
        return saveAndAnnounce();
      case "removeDevice":
        if (request.deviceId === peer.deviceId) throw new Error("今使っているPCは外せません。");
        removeDevice(state, request.deviceId);
        return saveAndAnnounce();
      case "removeMember":
        if (request.memberId === peer.memberId) throw new Error("自分は外せません。");
        removeMember(state, request.memberId);
        return saveAndAnnounce();
      case "setConfig":
        changeConfig(state, request.config, new Date());
        await saveAndAnnounce();
        sendChanges();
        return null;
      default:
        throw new Error("この中継では使えない操作です。");
    }
  }

  function serve(socket: WebSocket): void {
    let hello: Hello | null = null;
    let channel: Channel | null = null;
    let peer: Peer | null = null;
    let lastHeard = Date.now();
    const drop = () => socket.terminate();
    const helloTimer = setTimeout(drop, HELLO_TIMEOUT);
    const silenceTimer = setInterval(() => {
      if (Date.now() - lastHeard > silenceLimit) drop();
    }, silenceLimit / 5);
    const sending = createQueue(drop);
    // 鍵が合わない、形がおかしい相手とは、理由を告げずに切る
    const receiving = createQueue(drop);
    const send = (message: RelayMessage) =>
      sending(async () => {
        if (socket.readyState === socket.OPEN) socket.send(await channel!.seal(message));
      });
    const refuse = (refusal: Refusal) => {
      socket.send(JSON.stringify({ refusal }));
      socket.close();
    };

    async function greet(text: string): Promise<void> {
      const message = JSON.parse(text) as Hello;
      if (message.v !== 1 || !["invite", "device"].includes(message.kind)) return drop();
      const pending = message.kind === "device" ? joining.get(message.id) : undefined;
      const found = findSecret(state, message.kind, message.id, new Date());
      const secret = pending ? Buffer.from(pending.device.key, "base64") : null;
      if (!secret && "refusal" in found) return refuse(found.refusal);
      const ephemeral = await createEphemeral();
      const reply = { nonce: ephemeral.nonce, publicKey: ephemeral.publicKey };
      const key = secret ? new Uint8Array(secret) : (found as { secret: Uint8Array<ArrayBuffer> }).secret;
      channel = await openChannel("relay", key, message, reply, ephemeral.privateKey);
      hello = message;
      socket.send(JSON.stringify(reply));
    }

    /** 最初の暗号文を読めた時点で、鍵を持つ本人だと分かる */
    async function welcome({ id }: Hello): Promise<void> {
      const pending = joining.get(id);
      if (pending) {
        joining.delete(id);
        acceptDevice(state, pending.inviteId, pending.device);
      }
      const device = state.devices.find((item) => item.id === id && item.key);
      const member = device && state.members.find((item) => item.id === device.memberId);
      if (!device || !member) return drop();
      const since = new Date().toISOString();
      peer = { socket, deviceId: id, memberId: member.id, since, send };
      device.lastSeenAt = since;
      peers.add(peer);
      send({ push: "welcome", member: toInfo(member), place: place(), team: toTeam(state), format: FORMAT });
      await store.save();
      await announce();
    }

    async function answer(request: RelayRequest): Promise<unknown> {
      if (request.type === "ping") return null;
      if (peer) return handleMember(peer, request);
      if (request.type !== "join" || hello?.kind !== "invite") throw new Error("先に参加してください。");
      const invite = state.invites.find(({ id, status }) => id === hello!.id && status === "pending");
      if (!invite) throw new Error("この招待コードは使えません。");
      const member = findMember(state, invite.memberId);
      for (const [id, item] of joining) if (item.inviteId === invite.id) joining.delete(id);
      const device = createDevice(member.id, request.label, new Date());
      joining.set(device.id, { device, inviteId: invite.id });
      return { deviceId: device.id, key: device.key, member: toInfo(member), place: place() };
    }

    socket.on("message", (data: Buffer, isBinary: boolean) =>
      receiving(async () => {
        lastHeard = Date.now();
        // 外したPCから、切る直前に届いていたものは受け付けない
        if (socket.readyState !== socket.OPEN) return;
        if (!channel) return isBinary || data.length > MAX_HELLO ? drop() : greet(data.toString("utf8"));
        const request = (await channel.open(new Uint8Array(data))) as RelayRequest;
        clearTimeout(helloTimer);
        if (!peer && hello?.kind === "device") await welcome(hello);
        try {
          send({ re: request.id, ok: true, value: await answer(request) });
        } catch (error) {
          send({ re: request.id, ok: false, error: error instanceof Error ? error.message : "失敗しました。" });
        }
      }),
    );
    socket.on("error", drop);
    socket.on("close", () => {
      clearTimeout(helloTimer);
      clearInterval(silenceTimer);
      if (!peer) return;
      const { deviceId } = peer;
      peers.delete(peer);
      const device = state.devices.find(({ id }) => id === deviceId);
      if (device) device.lastSeenAt = new Date().toISOString();
      store
        .save()
        .then(announce)
        .catch(() => {});
    });
  }

  /** 中継のPCの画面から、管理者用のコードを作る。すでにいる人なら、PCを足す */
  async function createAdminCode(name: string): Promise<void> {
    if (inContainer && !state.address) throw new Error("先に、ほかのPCからつなぐアドレスを入れてください。");
    const known = state.members.find((member) => !member.removed && member.name === name.trim());
    const member = known ?? addMember(state, name, true);
    member.admin = true;
    for (const invite of state.invites) {
      if (invite.memberId !== member.id || invite.status !== "pending") continue;
      invite.status = "revoked";
      invite.secret = "";
    }
    await addInvite(state, member.id, new Date());
    await saveAndAnnounce();
  }

  async function handleHttp(request: IncomingMessage, response: ServerResponse, onAdminPort: boolean): Promise<void> {
    const headers = {
      "cache-control": "no-store",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
      "x-content-type-options": "nosniff",
    };
    const reply = (status: number, type: string, body: string) =>
      response.writeHead(status, { ...headers, "content-type": `${type}; charset=utf-8` }).end(body);
    const route = `${request.method} ${request.url}`;
    if (!(inContainer ? onAdminPort && hasLocalHost(request) : isLocal(request, port))) {
      return void (route === "GET /" ? reply(200, "text/html", REMOTE_PAGE) : reply(404, "text/plain", ""));
    }
    if (route === "GET /") return void reply(200, "text/html", LOCAL_PAGE);
    if (route === "GET /status") {
      const { members, ...counts } = await overview();
      // 一般のメンバーのコードは、管理者の画面だけに出す
      const view = members.map(({ name, admin, devices, invites }) => ({
        name,
        admin,
        devices: devices.map(({ label, online, since }) => ({ label, online, since })),
        code: admin ? (invites.find(({ code }) => code)?.code ?? null) : null,
      }));
      return void reply(200, "application/json", JSON.stringify({ ...counts, place: place(), asksAddress: inContainer, members: view }));
    }
    if (route === "POST /admin-code" || (route === "POST /address" && inContainer)) {
      // ほかのWebページから勝手に送られたものは受け付けない
      if (request.headers.origin !== `http://${request.headers.host}`) return void reply(403, "text/plain", "");
      let body = "";
      for await (const chunk of request) if ((body += chunk).length > 1000) return void reply(413, "text/plain", "");
      try {
        const { name, address } = JSON.parse(body);
        if (route === "POST /admin-code") {
          await createAdminCode(String(name ?? ""));
        } else {
          setAddress(state, String(address ?? ""));
          await saveAndAnnounce();
        }
        return void reply(200, "application/json", "{}");
      } catch (error) {
        const text = error instanceof Error ? error.message : "保存できませんでした。";
        return void reply(400, "application/json", JSON.stringify({ error: text }));
      }
    }
    reply(404, "text/plain", "");
  }

  const createPages = (onAdminPort: boolean) =>
    createServer((request, response) => {
      handleHttp(request, response, onAdminPort).catch((error: unknown) => {
        console.error("画面を返せませんでした:", error);
        response.destroy();
      });
    });
  const http = createPages(false);
  const adminPages = createPages(true);
  const sockets = new WebSocketServer({ server: http, maxPayload: MAX_MESSAGE });
  sockets.on("connection", (socket) => {
    if (sockets.clients.size <= MAX_CONNECTIONS) return serve(socket);
    socket.send(JSON.stringify({ refusal: "busy" satisfies Refusal }));
    socket.close();
  });

  const listen = (server: Server, wanted: number) =>
    new Promise<number>((resolve, reject) => {
      server.once("error", reject);
      server.listen(wanted, options.host ?? "0.0.0.0", () => {
        server.off("error", reject);
        resolve((server.address() as { port: number }).port);
      });
    });
  port = await listen(http, port);
  const openedAdminPort = inContainer ? await listen(adminPages, adminPort) : undefined;

  return {
    port,
    adminPort: openedAdminPort,
    close: async () => {
      for (const socket of sockets.clients) socket.terminate();
      await new Promise((resolve) => sockets.close(resolve));
      const closed = [http, adminPages].map((server) => new Promise((resolve) => server.close(resolve)));
      // 画面を開いたままのブラウザがいても、待たずに終わる
      for (const server of [http, adminPages]) server.closeAllConnections();
      await Promise.all(closed);
      await store.save();
    },
  };
}

/** このPCの名前で開いたか。別サイトの名前を127.0.0.1に向ける攻撃を防ぐ */
const hasLocalHost = (request: IncomingMessage) => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(request.headers.host ?? "");

/** 中継のPC自身のブラウザから開いたか。別サイトの名前を127.0.0.1に向ける攻撃も、Hostを見て防ぐ */
function isLocal(request: IncomingMessage, port: number): boolean {
  const from = (request.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
  const local = from === "::1" || from.startsWith("127.");
  return local && [`localhost:${port}`, `127.0.0.1:${port}`].includes(request.headers.host ?? "");
}
