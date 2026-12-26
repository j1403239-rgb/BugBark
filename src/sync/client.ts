import type { Bytes } from "./bytes";
import { type Channel, createEphemeral, createQueue, type Hello, openChannel } from "./channel";
import {
  PING_INTERVAL,
  type Refusal,
  REFUSALS,
  type RelayMessage,
  type RelayPlace,
  type RelayRequests,
  type RelayRequestType,
  SILENCE_LIMIT,
} from "./protocol";

export class RefusedError extends Error {
  constructor(readonly refusal: Refusal) {
    super(REFUSALS[refusal]);
  }
}

export class UnreachableError extends Error {
  constructor() {
    super("中継につながりません。");
  }
}

interface ConnectOptions {
  place: RelayPlace;
  kind: Hello["kind"];
  id: string;
  secret: Bytes;
  onPush?: (message: Extract<RelayMessage, { push: string }>) => void;
  onClose?: () => void;
}

const CONNECT_TIMEOUT = 4000;

export interface Connection {
  /** 実際につながったアドレス */
  address: string;
  request<T extends RelayRequestType>(type: T, args: RelayRequests[T]["args"]): Promise<RelayRequests[T]["result"]>;
  close(): void;
}

/** 中継のアドレスを順に試し、最初につながったものを使う */
export async function connectRelay(options: ConnectOptions): Promise<Connection> {
  for (const address of options.place.addresses) {
    try {
      return await connectTo(address, options);
    } catch (error) {
      if (error instanceof RefusedError) throw error;
    }
  }
  throw new UnreachableError();
}

async function connectTo(address: string, options: ConnectOptions): Promise<Connection> {
  const { place, kind, id, secret } = options;
  const ephemeral = await createEphemeral();
  const hello: Hello = { v: 1, kind, id, nonce: ephemeral.nonce, publicKey: ephemeral.publicKey };
  const socket = new WebSocket(`ws://${address}:${place.port}/`);
  socket.binaryType = "arraybuffer";

  return new Promise((resolve, reject) => {
    const waiting = new Map<number, { resolve: (value: never) => void; reject: (error: Error) => void }>();
    let channel: Channel | null = null;
    let nextId = 1;
    let lastHeard = Date.now();
    let beat: ReturnType<typeof setInterval> | undefined;
    const fail = (error: unknown) => {
      reject(error instanceof Error ? error : new UnreachableError());
      socket.close();
    };
    const timeout = setTimeout(() => fail(new UnreachableError()), CONNECT_TIMEOUT);
    const sending = createQueue(() => socket.close());
    const receiving = createQueue(fail);

    const connection: Connection = {
      address,
      request: (type, args) =>
        new Promise((done, failed) => {
          if (!channel || socket.readyState !== WebSocket.OPEN) return failed(new UnreachableError());
          const requestId = nextId++;
          waiting.set(requestId, { resolve: done as (value: never) => void, reject: failed });
          sending(async () => socket.send(await channel!.seal({ id: requestId, type, ...args })));
        }),
      close: () => socket.close(),
    };

    socket.onopen = () => socket.send(JSON.stringify(hello));
    socket.onmessage = ({ data }) =>
      receiving(async () => {
        lastHeard = Date.now();
        if (!channel) {
          const reply = JSON.parse(String(data));
          if (reply.refusal in REFUSALS) throw new RefusedError(reply.refusal);
          channel = await openChannel("client", secret, hello, reply, ephemeral.privateKey);
          // 相手も同じ鍵を持つ本物の中継か、最初のやりとりで確かめる
          connection.request("ping", {}).then(() => {
            clearTimeout(timeout);
            beat = setInterval(() => {
              if (Date.now() - lastHeard > SILENCE_LIMIT) socket.close();
              else connection.request("ping", {}).catch(() => {});
            }, PING_INTERVAL);
            resolve(connection);
          }, fail);
          return;
        }
        const message = (await channel.open(new Uint8Array(data as ArrayBuffer))) as RelayMessage;
        if ("push" in message) return options.onPush?.(message);
        const request = waiting.get(message.re);
        waiting.delete(message.re);
        if (message.ok) request?.resolve(message.value as never);
        else request?.reject(new Error(message.error));
      });
    socket.onclose = () => {
      clearTimeout(timeout);
      clearInterval(beat);
      reject(new UnreachableError());
      for (const request of waiting.values()) request.reject(new UnreachableError());
      waiting.clear();
      options.onClose?.();
    };
  });
}
