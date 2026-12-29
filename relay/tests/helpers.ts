import { mkdtemp } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach } from "vitest";
import { fromBase64 } from "../../src/sync/bytes";
import { type Connection, connectRelay, RefusedError } from "../../src/sync/client";
import { decodeInvite, inviteId } from "../../src/sync/invite";
import type { Credentials, Overview, RelayMessage } from "../../src/sync/protocol";
import { type Relay, startRelay } from "../src/server";
import { Store } from "../src/store";

type Push = Extract<RelayMessage, { push: string }>;

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const findPlace = (port: number) => ({ addresses: ["127.0.0.1"], port });
export const until = async <T>(check: () => T | undefined | false | null, limit = 3000): Promise<T> => {
  for (const start = Date.now(); Date.now() - start < limit; await new Promise((r) => setTimeout(r, 10))) {
    const value = check();
    if (value) return value;
  }
  throw new Error("時間内に終わりませんでした");
};

export async function start(directory?: string, port = 0, silenceLimit?: number, adminPort?: number) {
  const folder = directory ?? (await mkdtemp(join(tmpdir(), "bugbark-")));
  const store = await Store.load(folder);
  const relay = await startRelay({ store, port, host: "127.0.0.1", findPlace, silenceLimit, adminPort });
  let open = true;
  const stop = async () => {
    if (open) await relay.close();
    open = false;
  };
  cleanups.push(stop);
  return { folder, store, relay, stop };
}

export function http(relay: Relay, method: string, path: string, body = "", headers: Record<string, string> = {}) {
  return new Promise<{ status: number; text: string }>((resolve, reject) => {
    const request = httpRequest({ host: "127.0.0.1", port: relay.port, method, path, headers }, (response) => {
      let text = "";
      response.on("data", (chunk) => (text += chunk)).on("end", () => resolve({ status: response.statusCode!, text }));
    });
    request.on("error", reject).end(body);
  });
}
export const adminCode = async (relay: Relay, name = "管理者") => {
  const origin = `http://127.0.0.1:${relay.port}`;
  await http(relay, "POST", "/admin-code", JSON.stringify({ name }), { origin });
  const { members } = JSON.parse((await http(relay, "GET", "/status")).text);
  return members.find((member: { name: string }) => member.name === name).code as string;
};

export async function redeem(code: string, label = "Windows / Chrome 140"): Promise<Credentials> {
  const { address, port, secret } = await decodeInvite(code);
  const place = { addresses: [address], port };
  const connection = await connectRelay({ place, kind: "invite", id: await inviteId(secret), secret });
  try {
    return await connection.request("join", { label });
  } finally {
    connection.close();
  }
}

export interface Client extends Connection {
  overview: () => Overview | null;
  closed: () => boolean;
  /** 届いた知らせを、届いた順に並べたもの */
  pushes: Push[];
}
export async function connect({ deviceId, key, place }: Credentials): Promise<Client> {
  let overview: Overview | null = null;
  let closed = false;
  const pushes: Push[] = [];
  const connection = await connectRelay({
    place,
    kind: "device",
    id: deviceId,
    secret: fromBase64(key),
    onPush: (message) => {
      pushes.push(message);
      if (message.push === "overview") overview = message.overview;
    },
    onClose: () => {
      closed = true;
    },
  });
  cleanups.push(() => connection.close());
  return Object.assign(connection, { overview: () => overview, closed: () => closed, pushes });
}
export const refusal = (promise: Promise<unknown>) =>
  promise.then(
    () => "accepted",
    (error) => (error instanceof RefusedError ? error.refusal : String(error)),
  );
export const memberOf = (overview: Overview | null, name: string) => overview?.members.find((member) => member.name === name);

export async function team() {
  const server = await start();
  const credentials = await redeem(await adminCode(server.relay));
  const admin = await connect(credentials);
  const invite = async (name: string) => {
    await admin.request("invite", { names: [name] });
    return until(() => memberOf(admin.overview(), name)?.invites[0]?.code);
  };
  return { ...server, admin, credentials, invite };
}
