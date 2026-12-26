import { type Bytes, concat, fromBase64, randomBytes, sha256, toBase64, utf8 } from "./bytes";

/**
 * 中継との暗号化した通信路。
 *
 * つなぐたびに使い捨ての鍵（ECDH）を作り、招待の合言葉かPCごとの鍵と混ぜて、その回だけの鍵にする。
 * - 合言葉や鍵を知らない相手は、なりすますことも読むこともできない
 * - 使用済みのコードがあとから漏れても、記録しておいた通信は読めない
 * - 前の通信を送り直されても、鍵が違うので受け付けない
 */
export interface Hello {
  v: 1;
  kind: "invite" | "device";
  id: string;
  nonce: string;
  publicKey: string;
}

export interface HelloReply {
  nonce: string;
  publicKey: string;
}

const CURVE = { name: "ECDH", namedCurve: "P-256" } as const;

export interface Ephemeral {
  nonce: string;
  publicKey: string;
  privateKey: CryptoKey;
}

export async function createEphemeral(): Promise<Ephemeral> {
  const pair = (await crypto.subtle.generateKey(CURVE, false, ["deriveBits"])) as CryptoKeyPair;
  const publicKey = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  return {
    nonce: toBase64(randomBytes(16)),
    publicKey: toBase64(publicKey),
    privateKey: pair.privateKey,
  };
}

export async function openChannel(
  role: "client" | "relay",
  secret: Bytes,
  hello: Hello,
  reply: HelloReply,
  privateKey: CryptoKey,
): Promise<Channel> {
  const theirs = fromBase64(role === "client" ? reply.publicKey : hello.publicKey);
  const publicKey = await crypto.subtle.importKey("raw", theirs, CURVE, false, []);
  const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: publicKey }, privateKey, 256);
  const material = concat(new Uint8Array(shared), secret);
  // 途中で書き換えられたら鍵が合わなくなるよう、やりとりの中身も鍵に混ぜる
  const salt = await sha256(
    utf8(
      [hello.v, hello.kind, hello.id, hello.nonce, hello.publicKey, reply.nonce, reply.publicKey].join("|"),
    ),
  );
  const base = await crypto.subtle.importKey("raw", material, "HKDF", false, ["deriveKey"]);
  const derive = (direction: string) =>
    crypto.subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt, info: utf8(`bugbark/1/${direction}`) },
      base,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
  const [toRelay, toClient] = await Promise.all([derive("to-relay"), derive("to-client")]);
  return role === "client" ? new Channel(toRelay, toClient) : new Channel(toClient, toRelay);
}

export class Channel {
  private sent = 0;
  private received = 0;

  constructor(
    private readonly sendKey: CryptoKey,
    private readonly receiveKey: CryptoKey,
  ) {}

  async seal(message: unknown): Promise<Bytes> {
    const iv = counter(this.sent++);
    const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, this.sendKey, utf8(JSON.stringify(message)));
    return new Uint8Array(data);
  }

  /** 書き換え、順番の入れ替え、送り直しがあれば失敗する */
  async open(data: Bytes): Promise<unknown> {
    const iv = counter(this.received++);
    const text = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, this.receiveKey, data);
    return JSON.parse(new TextDecoder().decode(text));
  }
}

function counter(value: number): Bytes {
  const iv = new Uint8Array(12);
  new DataView(iv.buffer).setBigUint64(4, BigInt(value));
  return iv;
}

/** 送る順番と届く順番を守って、1つずつ処理する */
export function createQueue(onError: (error: unknown) => void): (task: () => Promise<void>) => void {
  let tail = Promise.resolve();
  return (task) => {
    tail = tail.then(task).catch(onError);
  };
}
