import { describe, expect, it } from "vitest";
import { randomBytes } from "../../src/sync/bytes";
import { createEphemeral, type Hello, openChannel } from "../../src/sync/channel";
import { decodeInvite, encodeInvite, newInviteSecret } from "../../src/sync/invite";

describe("招待コード", () => {
  const invite = { address: "192.168.1.20", port: 47800, secret: newInviteSecret() };

  it("4文字ずつ8組で、元に戻せる", async () => {
    const code = await encodeInvite(invite);
    expect(code).toMatch(/^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/);
    expect(await decodeInvite(code)).toEqual(invite);
  });

  it("小文字、空白、全角の横棒、OとI の打ち間違いを受け付ける", async () => {
    const code = await encodeInvite({ address: "10.0.0.1", port: 47800, secret: new Uint8Array(12) });
    expect(code).toContain("0");
    const typed = ` ${code.toLowerCase().replace(/0/g, "o").replace(/1/g, "l").replace(/-/g, "ー")}\n`;
    expect((await decodeInvite(typed)).address).toBe("10.0.0.1");
  });

  it("途中で切れたコードと打ち間違いを、別々に知らせる", async () => {
    const code = await encodeInvite(invite);
    await expect(decodeInvite(code.slice(0, -5))).rejects.toThrow("形が違います");
    await expect(decodeInvite("")).rejects.toThrow("形が違います");
    const wrong = (code[5] === "2" ? "3" : "2") + code.slice(6);
    await expect(decodeInvite(code.slice(0, 5) + wrong)).rejects.toThrow("打ち間違い");
  });
});

describe("暗号化した通信路", () => {
  async function pair(clientSecret = randomBytes(12), relaySecret = clientSecret) {
    const [mine, theirs] = await Promise.all([createEphemeral(), createEphemeral()]);
    const hello: Hello = { v: 1, kind: "device", id: "a", nonce: mine.nonce, publicKey: mine.publicKey };
    return Promise.all([
      openChannel("client", clientSecret, hello, theirs, mine.privateKey),
      openChannel("relay", relaySecret, hello, theirs, theirs.privateKey),
    ]);
  }

  it("両方向に送れて、途中では読めない", async () => {
    const [client, relay] = await pair();
    const sealed = await client.seal({ text: "ひみつ" });
    expect(new TextDecoder().decode(sealed)).not.toContain("ひみつ");
    expect(await relay.open(sealed)).toEqual({ text: "ひみつ" });
    expect(await client.open(await relay.seal([1]))).toEqual([1]);
  });

  it("鍵が違う相手とは話せない", async () => {
    const [client, relay] = await pair(randomBytes(12), randomBytes(12));
    await expect(relay.open(await client.seal("x"))).rejects.toThrow();
  });

  it("送り直しと書き換えを受け付けない", async () => {
    const [client, relay] = await pair();
    const sealed = await client.seal("1");
    await relay.open(sealed);
    await expect(relay.open(sealed)).rejects.toThrow();
    const [client2, relay2] = await pair();
    const changed = await client2.seal("1");
    changed[0]! ^= 1;
    await expect(relay2.open(changed)).rejects.toThrow();
  });
});
