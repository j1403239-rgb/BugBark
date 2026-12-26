import { type Bytes, concat, fromBase32, randomBytes, sha256, toBase32, toHex, utf8 } from "./bytes";

/**
 * 招待コード。中継の場所と、1回だけ使える合言葉が入っている。
 * 中継のPCの画面を見ながら打ち込めるよう、4文字ずつ8組に収める。
 *
 *   版(1) + IPv4アドレス(4) + ポート(2) + 合言葉(12) + 打ち間違いの検査(1) = 20バイト
 */
export interface Invite {
  address: string;
  port: number;
  secret: Bytes;
}

const VERSION = 1;
const LENGTH = 20;
const SECRET_START = 7;

export const newInviteSecret = () => randomBytes(12);

export async function encodeInvite({ address, port, secret }: Invite): Promise<string> {
  const body = concat(
    Uint8Array.of(VERSION),
    Uint8Array.from(address.split("."), Number),
    Uint8Array.of(port >> 8, port & 0xff),
    secret,
  );
  const code = toBase32(concat(body, (await sha256(body)).subarray(0, 1)));
  return (code.match(/.{4}/g) ?? []).join("-");
}

export async function decodeInvite(text: string): Promise<Invite> {
  const data = fromBase32(text.replace(/[\s\-‐‑–—―ー－]/g, ""));
  if (!data || data.length !== LENGTH) {
    throw new Error("招待コードの形が違います。4文字ずつ8組のコードを、最後まで入れてください。");
  }
  const body = data.slice(0, LENGTH - 1);
  if ((await sha256(body))[0] !== data[LENGTH - 1]) {
    throw new Error("招待コードに打ち間違いがあります。もう一度確かめてください。");
  }
  if (body[0] !== VERSION) throw new Error("この招待コードは、拡張機能を新しくしないと使えません。");
  return {
    address: [...body.subarray(1, 5)].join("."),
    port: (body[5]! << 8) | body[6]!,
    secret: body.slice(SECRET_START),
  };
}

/** 合言葉を明かさずに、どの招待かを中継に伝えるための番号 */
export async function inviteId(secret: Bytes): Promise<string> {
  return toHex((await sha256(concat(utf8("bugbark invite "), secret))).subarray(0, 8));
}
