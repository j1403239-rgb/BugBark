"use strict";
(() => {
  // src/client.ts
  var OUTDATED = "BugBarkが新しくなりました。BugBarkのアイコンを押して、更新してください。";
  var checking;
  function isOutdated() {
    checking ??= findOutdated();
    return checking;
  }
  async function findOutdated() {
    if (chrome.runtime.getManifest().version !== "0.3.5") return true;
    try {
      const reply = await chrome.runtime.sendMessage({ type: "getVersion" });
      return !reply?.ok || reply.value !== "0.3.5";
    } catch {
      return false;
    }
  }

  // src/core/browser.ts
  function osName(userAgent) {
    if (userAgent.includes("Windows")) return "Windows";
    if (userAgent.includes("Mac OS X")) return "macOS";
    if (userAgent.includes("CrOS")) return "ChromeOS";
    return userAgent.includes("Linux") ? "Linux" : null;
  }

  // src/core/config.ts
  function toOrigin(url) {
    if (!URL.canParse(url)) return null;
    const { origin, protocol } = new URL(url);
    return protocol === "http:" || protocol === "https:" ? origin : null;
  }
  function parseSites(text) {
    return text.split("\n").flatMap((line) => {
      const words = line.trim().split(/\s+/);
      const url = words.pop();
      if (!url) return [];
      const origin = toOrigin(url);
      if (!origin) throw new Error(`「${line.trim()}」を読めません。最後に、http:// か https:// で始まるURLを書いてください。`);
      return [{ name: words.join(" "), origin }];
    });
  }
  function formatSites(sites) {
    return sites.map(({ name, origin }) => `${name} ${origin}`.trim()).join("\n");
  }

  // src/core/equal.ts
  function isEqual(a, b) {
    if (Object.is(a, b)) return true;
    if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    const [left, right] = [a, b];
    const keys = Object.keys(left);
    return keys.length === Object.keys(right).length && keys.every((key) => Object.hasOwn(right, key) && isEqual(left[key], right[key]));
  }

  // src/core/relay-status.ts
  function describeStatus(status) {
    switch (status.state) {
      case "none":
        return "まだチームに参加していません。";
      case "connecting":
        return `${status.member.name}: 中継につないでいます…`;
      case "online":
        return `${status.member.name}: 中継に接続中`;
      case "offline":
        return `${status.member.name}: 中継につながっていません（自動でつなぎ直します）`;
      case "removed":
        return status.reason;
    }
  }
  function unreachableHelp(os) {
    return [
      "中継を入れたPCが起動しているか",
      "このPCが、中継のPCと同じネットワーク（Wi-Fiなど）につながっているか",
      ...os === "macOS" ? ["Macの「システム設定 > プライバシーとセキュリティ > ローカルネットワーク」で、Chromeがオンになっているか"] : []
    ];
  }
  function formatAgo(iso, now) {
    const minutes = Math.floor((now.getTime() - new Date(iso).getTime()) / 6e4);
    if (minutes < 1) return "たった今";
    if (minutes < 60) return `${minutes}分前`;
    if (minutes < 60 * 24) return `${Math.floor(minutes / 60)}時間前`;
    return `${Math.floor(minutes / (60 * 24))}日前`;
  }

  // src/relay-port.ts
  var RELAY_PORT = "relay";
  function openRelayPort(onSnapshot) {
    const waiting = /* @__PURE__ */ new Map();
    let nextId = 1;
    let port;
    const open = () => {
      port = chrome.runtime.connect({ name: RELAY_PORT });
      port.onMessage.addListener((message) => {
        if ("snapshot" in message) return onSnapshot(message.snapshot);
        const request = waiting.get(message.re);
        waiting.delete(message.re);
        if (message.ok) request?.resolve();
        else request?.reject(new Error(message.error));
      });
      port.onDisconnect.addListener(() => {
        for (const { reject } of waiting.values()) reject(new Error("もう一度試してください。"));
        waiting.clear();
        setTimeout(open, 300);
      });
    };
    isOutdated().then((outdated) => outdated || open());
    const ask = async (request) => {
      if (await isOutdated()) throw new Error(OUTDATED);
      return new Promise((resolve, reject) => {
        const id = nextId++;
        waiting.set(id, { resolve, reject });
        port.postMessage({ ...request, id });
      });
    };
    return {
      join: (code) => ask({ type: "join", code }),
      share: () => ask({ type: "share" }),
      setHidden: (personId, hidden) => ask({ type: "setHidden", personId, hidden }),
      send: (request, args) => ask({ type: "send", request, args })
    };
  }

  // src/ui/dom.ts
  function h(tag, props = {}, ...children) {
    const element = Object.assign(document.createElement(tag), props);
    element.append(...children.filter((child) => child !== null && child !== false));
    return element;
  }

  // src/ui/confirm.ts
  function confirmButton(label, run2, problem) {
    const button = h("button", { type: "button", className: "danger" }, label);
    let confirmed = false;
    button.addEventListener("click", async () => {
      if (!confirmed) {
        confirmed = true;
        button.textContent = `本当に${label}`;
        return;
      }
      button.disabled = true;
      try {
        await run2();
      } catch (error) {
        problem.textContent = error instanceof Error ? error.message : "うまくいきませんでした。";
        problem.hidden = false;
        button.disabled = false;
      }
    });
    return button;
  }

  // src/options/main.ts
  var $ = (id) => document.getElementById(id);
  var latest = null;
  var rejoining = false;
  var shownMembers = "";
  var shownConfig = null;
  var relay = openRelayPort((snapshot) => {
    latest = snapshot;
    render();
  });
  isOutdated().then((outdated) => {
    if (outdated) $("status").textContent = OUTDATED;
  });
  setInterval(render, 3e4);
  function render() {
    if (!latest) return;
    const { status, overview, sharing } = latest;
    const joined = status.state !== "none" && status.state !== "removed";
    $("status").textContent = describeStatus(status);
    $("join").hidden = joined && !rejoining;
    $("rejoin").hidden = !joined || rejoining;
    $("replace-note").hidden = sharing.shared === 0;
    $("help").hidden = status.state !== "offline";
    if (status.state === "offline") showHelp(status.url);
    $("admin").hidden = !overview;
    if (overview) renderOverview(overview);
    if (sharing.config) renderConfig(sharing.config);
  }
  function renderConfig(config) {
    if (isEqual(config, shownConfig)) return;
    shownConfig = config;
    $("product").value = config.product;
    $("sites").value = formatSites(config.environments);
    $("query").value = config.pageKeys.query.join(" ");
    $("hash-route").checked = config.pageKeys.hashRoute;
    $("branch").value = config.defaultBranch;
  }
  function readConfig() {
    return {
      product: $("product").value.trim(),
      environments: parseSites($("sites").value),
      pageKeys: {
        query: $("query").value.split(/[\s,、]+/).filter(Boolean),
        hashRoute: $("hash-route").checked
      },
      defaultBranch: $("branch").value.trim()
    };
  }
  function showHelp(url) {
    const link = h("a", { href: url, target: "_blank", rel: "noreferrer" }, url);
    $("help").replaceChildren(
      h("div", {}, "つながらないときは、次を確かめてください。"),
      h("ul", {}, ...unreachableHelp(osName(navigator.userAgent)).map((text) => h("li", {}, text))),
      h("div", {}, link, " を開いて「つながりました」と出れば、ネットワークの問題ではありません。")
    );
  }
  function renderOverview(overview) {
    const now = /* @__PURE__ */ new Date();
    const total = overview.members.filter(({ devices }) => devices.length > 0).length;
    const waiting = overview.members.reduce((sum, { invites }) => sum + invites.length, 0);
    $("counts").replaceChildren(
      `接続中 ${overview.onlineMembers}人（${overview.onlineDevices}台）`,
      h("small", {}, ` / 参加済み ${total}人・使われていない招待コード ${waiting}件`)
    );
    const key = JSON.stringify([ownId(), overview, overview.members.flatMap(({ devices }) => devices.map((d) => formatAgo(d.since, now)))]);
    if (key === shownMembers) return;
    shownMembers = key;
    $("members").replaceChildren(...overview.members.map((member) => createMember(member, now)));
  }
  function ownId() {
    return !latest || latest.status.state === "none" ? null : latest.status.member.id;
  }
  function createMember(member, now) {
    const problem = $("member-problem");
    const add = h("button", { type: "button" }, "PCを追加");
    add.addEventListener("click", () => run(problem, () => relay.send("addDevice", { memberId: member.id })));
    const own = member.id === ownId();
    return h(
      "li",
      {},
      h(
        "div",
        { className: "row" },
        h("strong", { className: "grow" }, member.name, member.admin && "（管理者）"),
        add,
        !own && confirmButton("メンバーから外す", () => relay.send("removeMember", { memberId: member.id }), problem)
      ),
      ...member.devices.map((device) => createDevice(device, now, problem)),
      ...member.invites.map((invite) => createInvite(invite, problem))
    );
  }
  function createDevice(device, now, problem) {
    const when = formatAgo(device.since, now);
    const state = h(
      "span",
      { className: device.online ? "state on" : "state", title: new Date(device.since).toLocaleString("ja-JP") },
      device.online ? `接続中（${when}から）` : `切断中（最後の接続 ${when}）`
    );
    return h(
      "div",
      { className: "row device" },
      h("span", { className: "grow" }, state, h("span", { className: "muted" }, `　${device.label}`)),
      confirmButton("このPCを外す", () => relay.send("removeDevice", { deviceId: device.id }), problem)
    );
  }
  function createInvite({ id, code, expiresAt }, problem) {
    const until = new Date(expiresAt).toLocaleDateString("ja-JP");
    const revoke = confirmButton("取り消す", () => relay.send("revokeInvite", { inviteId: id }), problem);
    if (!code) {
      return h("div", { className: "row invite" }, h("span", { className: "grow muted" }, `招待コード: 期限切れ（${until}まで）`), revoke);
    }
    const copy = h("button", { type: "button" }, "コピー");
    copy.addEventListener("click", async () => {
      await navigator.clipboard.writeText(code);
      copy.textContent = "コピーしました";
    });
    return h(
      "div",
      { className: "row invite" },
      h("span", { className: "grow" }, h("code", {}, code), h("div", { className: "muted" }, `まだ使われていません（${until}まで、1回だけ使えます）`)),
      copy,
      revoke
    );
  }
  async function run(problem, task) {
    problem.hidden = true;
    try {
      await task();
      return true;
    } catch (error) {
      problem.textContent = error instanceof Error ? error.message : "うまくいきませんでした。";
      problem.hidden = false;
      return false;
    }
  }
  $("join").addEventListener("submit", async (event) => {
    event.preventDefault();
    const code = $("code");
    const button = $("join").querySelector("button");
    button.disabled = true;
    if (await run($("join-problem"), () => relay.join(code.value))) {
      code.value = "";
      rejoining = false;
    }
    button.disabled = false;
    render();
  });
  $("rejoin").addEventListener("click", () => {
    rejoining = true;
    render();
    $("code").focus();
  });
  $("invite").addEventListener("submit", async (event) => {
    event.preventDefault();
    const names = $("names");
    const list = names.value.split("\n").filter((name) => name.trim());
    if (await run($("invite-problem"), () => relay.send("invite", { names: list }))) names.value = "";
  });
  $("config").addEventListener("input", () => {
    $("config-result").textContent = "";
  });
  $("config").addEventListener("submit", async (event) => {
    event.preventDefault();
    const saved = await run($("config-problem"), async () => relay.send("setConfig", { config: readConfig() }));
    $("config-result").textContent = saved ? "保存しました。" : "";
  });
})();
