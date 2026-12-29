const STYLE = `
  body { max-width: 40em; margin: 6vh auto; padding: 0 20px; font: 16px/1.7 system-ui, "Noto Sans CJK JP", "Yu Gothic UI", Meiryo, sans-serif; color: #1f2328; background: #fff; }
  h1 { font-size: 22px; } h2 { margin-top: 2em; font-size: 17px; }
  .count { font-size: 28px; font-weight: 600; }
  ul { padding: 0; list-style: none; } li { padding: 8px 0; border-top: 1px solid #d0d7de; }
  small { color: #59636e; } .on { color: #1a7f37; } .problem { color: #b91c1c; }
  code { display: block; margin: 6px 0; padding: 12px; border: 1.5px dashed #b45309; border-radius: 8px; background: #fffbeb; font: 600 20px/1.6 ui-monospace, monospace; letter-spacing: .04em; }
  input, button { padding: 8px 12px; border: 1px solid #8c959f; border-radius: 6px; font: inherit; }
  button { border-color: #92400e; background: #92400e; color: #fff; cursor: pointer; }
`;

/** ほかのPCから開いたときの画面。つながることだけを伝え、中身は出さない */
export const REMOTE_PAGE = `<!doctype html>
<html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>BugBark 中継</title><style>${STYLE}</style>
<h1>BugBarkの中継につながりました</h1>
<p>このPCから中継を使えます。拡張機能の設定ページに、招待コードを貼り付けてください。</p>
</html>`;

/** 中継のPC自身で開いたときの画面 */
export const LOCAL_PAGE = `<!doctype html>
<html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>BugBark 中継</title><style>${STYLE}</style>
<h1>BugBarkの中継が動いています</h1>
<p class="count" id="count">…</p>
<p><small id="place"></small></p>
<ul id="members"></ul>
<section id="address-section" hidden>
<h2>ほかのPCからつなぐアドレス</h2>
<p>このPCの、ネットワークの中でのアドレスを入れてください。招待コードに入ります。</p>
<form id="address-form"><input id="address" inputmode="decimal" placeholder="192.168.1.10" aria-label="ほかのPCからつなぐアドレス" required> <button>保存</button></form>
<p class="problem" id="address-problem" role="alert"></p>
<ul>
<li><small>Windows: 「設定 &gt; ネットワークとインターネット」で、使っている接続のプロパティにある「IPv4 アドレス」</small></li>
<li><small>Mac: 「システム設定 &gt; ネットワーク」で、使っている接続の「詳細」にある「IPアドレス」</small></li>
<li><small>Linux: 端末で hostname -I を実行して、最初に出るもの</small></li>
<li><small>このPC1台だけで試すとき: 127.0.0.1</small></li>
</ul>
</section>
<section id="code-section" hidden>
<h2>管理者用の招待コード</h2>
<p>管理者になる人の名前を入れてください。すでにいる人の名前を入れると、その人のPCを追加します。</p>
<form id="form"><input id="name" maxlength="40" aria-label="管理者の名前" required> <button>コードを作る</button></form>
<p class="problem" id="problem" role="alert"></p>
<div id="codes"></div>
</section>
<script>
  const $ = (id) => document.getElementById(id);
  const make = (tag, text, className = "") => Object.assign(document.createElement(tag), { textContent: text, className });
  let shown = "";
  let address = "";
  async function refresh() {
    let text;
    try { text = await (await fetch("/status")).text(); }
    catch { $("count").textContent = "中継が止まっています"; shown = ""; return; }
    if (text === shown) return;
    shown = text;
    const status = JSON.parse(text);
    $("count").textContent = "接続中 " + status.onlineMembers + "人（" + status.onlineDevices + "台）";
    const known = status.place.addresses[0] ?? "";
    $("address-section").hidden = !status.asksAddress;
    $("code-section").hidden = status.asksAddress && !known;
    // 書きかけのアドレスを消さないよう、保存したものが変わったときだけ入れ直す
    if (address !== known) $("address").value = address = known;
    $("place").textContent = status.asksAddress && !known ? "" : "ほかのPCで http://" + (known || "?") + ":" + status.place.port + "/ を開くと、つながるか確かめられます。";
    $("members").replaceChildren(...status.members.map((member) => {
      const item = make("li", member.name + (member.admin ? "（管理者）" : ""));
      if (member.devices.length === 0) item.append(document.createElement("br"), make("small", "まだ参加していません"));
      for (const device of member.devices) {
        const when = new Date(device.since).toLocaleString("ja-JP");
        item.append(document.createElement("br"), make("small", device.label + "・" + (device.online ? "接続中（" + when + "から）" : "最後の接続 " + when), device.online ? "on" : ""));
      }
      return item;
    }));
    $("codes").replaceChildren(...status.members.filter((member) => member.code).map((member) => {
      const box = make("div", member.name + "さん用。拡張機能の設定ページに入れてください（1回だけ、7日以内）。");
      box.append(make("code", member.code));
      return box;
    }));
  }
  const onSubmit = (form, problem, path, read, done) =>
    $(form).addEventListener("submit", async (event) => {
      event.preventDefault();
      const response = await fetch(path, { method: "POST", body: JSON.stringify(read()) });
      $(problem).className = response.ok ? "on" : "problem";
      $(problem).textContent = response.ok ? "" : (await response.json()).error;
      if (response.ok) done();
      refresh();
    });
  onSubmit("form", "problem", "/admin-code", () => ({ name: $("name").value }), () => ($("name").value = ""));
  onSubmit("address-form", "address-problem", "/address", () => ({ address: $("address").value }), () => ($("address-problem").textContent = "保存しました。"));
  refresh();
  setInterval(refresh, 2000);
</script>
</html>`;
