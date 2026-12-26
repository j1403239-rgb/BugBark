// 同じネットワークのPCどうしがつながるかを確かめるツール。指摘のデータは一切扱わない。
// 使い方: node relay/check.mjs [ポート番号]
import { createServer } from "node:http";
import { networkInterfaces } from "node:os";

const PORT = Number(process.argv[2] ?? 47800);
const LIFETIME_MINUTES = 10;

const PAGE = `<!doctype html>
<html lang="ja">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>BugBark 接続の確認</title>
<style>
  body { max-width: 32em; margin: 15vh auto; padding: 0 20px; font: 16px/1.7 system-ui, "Yu Gothic UI", Meiryo, sans-serif; }
  h1 { font-size: 22px; }
</style>
<h1 id="title">確認しています…</h1>
<p id="detail">そのままお待ちください。</p>
<script>
  const show = (title, detail) => {
    document.querySelector("#title").textContent = title;
    document.querySelector("#detail").textContent = detail;
  };
  // 中継から送られてくる合図（同期で使う向きの通信）を待ち、返事をする
  const events = new EventSource("/events");
  const timer = setTimeout(() => show("合図が届きません", "ページは開けましたが、中継からの合図が届きませんでした。この文面をそのまま伝えてください。"), 8000);
  events.onmessage = async ({ data }) => {
    clearTimeout(timer);
    events.close();
    const started = performance.now();
    const reply = await fetch("/reply?signal=" + data, { method: "POST" });
    const ms = Math.round(performance.now() - started);
    if (reply.ok) show("つながりました", "両方向の通信ができました（往復 " + ms + " ミリ秒）。この画面は閉じてかまいません。");
    else show("返事を送れませんでした", "中継を起動し直して、もう一度開いてください。");
  };
</script>
</html>`;

/** 仮想のネットワークは、ほかのPCからつながらないことが多いので後ろに回す */
function addresses() {
  const virtual = /vethernet|virtual|vmware|vbox|docker|wsl|loopback|tailscale|zerotier|tun|tap|bridge|awdl|llw|vmnet|vmenet/i;
  return Object.entries(networkInterfaces())
    .flatMap(([name, list = []]) =>
      list
        .filter(({ family, internal, address }) => family === "IPv4" && !internal && !address.startsWith("169.254."))
        .map(({ address }) => ({ name, address, virtual: virtual.test(name) })),
    )
    .sort((a, b) => Number(a.virtual) - Number(b.virtual));
}

const clean = (address = "") => address.replace(/^::ffff:/, "");
const own = new Set(["127.0.0.1", "::1", ...addresses().map(({ address }) => address)]);
const signals = new Set();

const server = createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://relay");
  const from = clean(request.socket.remoteAddress);
  if (request.method === "GET" && url.pathname === "/") {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }).end(PAGE);
  } else if (request.method === "GET" && url.pathname === "/events") {
    const signal = crypto.randomUUID();
    signals.add(signal);
    response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
    response.write(`data: ${signal}\n\n`);
  } else if (request.method === "POST" && url.pathname === "/reply" && signals.delete(url.searchParams.get("signal"))) {
    response.writeHead(204).end();
    if (own.has(from)) console.log(`・このPC自身（${from}）から開きました。別のPCかスマートフォンでも開いてください。`);
    else console.log(`✔ ${from} とつながりました。両方向の通信ができています。`);
  } else {
    response.writeHead(404).end();
  }
});

server.on("error", (error) => {
  if (error.code === "EADDRINUSE") {
    console.error(`ポート ${PORT} は使用中です。別の番号で試してください（例: node relay/check.mjs ${PORT + 1}）`);
  } else console.error("起動できませんでした:", error.message);
  process.exit(1);
});

server.listen(PORT, "0.0.0.0", () => {
  const found = addresses();
  console.log("同じネットワークの別のPCかスマートフォンで、次のURLを開いてください。\n");
  for (const { name, address, virtual } of found) {
    console.log(`  http://${address}:${PORT}/   （${name}${virtual ? "、仮想。通常は使いません" : ""}）`);
  }
  if (found.length === 0) console.log("  使えるネットワークが見つかりません。Wi-Fiにつながっているか確認してください。");
  if (process.env.WSL_DISTRO_NAME) {
    console.log("\n注意: WSLの中で動いています。ほかのPCからつながらないことが多いので、WindowsのPowerShellで起動してください。");
  }
  console.log("\nページが開けないときは、次を確認してください。");
  console.log("  ・開く側がMac: システム設定 > プライバシーとセキュリティ > ローカルネットワーク で、Chromeをオンにする");
  if (process.platform === "darwin") {
    console.log("  ・このMac: 「ネットワーク受信接続」の確認が出たら許可する（システム設定 > ネットワーク > ファイアウォール）");
  } else if (process.platform === "win32") {
    console.log("  ・このPC: ファイアウォールの確認が出たら、プライベートネットワークを許可する");
  }
  console.log("  ・両方が同じWi-Fiにつながっているか（来客用のWi-Fiでは、端末どうしの通信が止められていることがあります）");
  console.log(`\n${LIFETIME_MINUTES}分で自動的に終わります。やめるときは Ctrl+C を押してください。\n`);
});

setTimeout(() => {
  console.log("時間になったので終わります。");
  process.exit(0);
}, LIFETIME_MINUTES * 60_000);
