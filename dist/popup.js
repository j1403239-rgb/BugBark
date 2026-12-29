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
    if (chrome.runtime.getManifest().version !== "0.3.6") return true;
    try {
      const reply = await chrome.runtime.sendMessage({ type: "getVersion" });
      return !reply?.ok || reply.value !== "0.3.6";
    } catch {
      return false;
    }
  }
  async function send(type, args) {
    if (!isConnected()) throw new Error("拡張機能が更新されました。ページを読み込み直してください。");
    if (await isOutdated()) throw new Error(OUTDATED);
    const reply = await chrome.runtime.sendMessage({ type, ...args });
    if (!reply) throw new Error("拡張機能から返事がありません。ページを読み込み直してください。");
    if (!reply.ok) throw new Error(reply.error);
    return reply.value;
  }
  function isConnected() {
    return Boolean(chrome.runtime?.id);
  }

  // src/core/colors.ts
  var COLORS = [
    "#b45309",
    "#1d4ed8",
    "#15803d",
    "#7e22ce",
    "#be185d",
    "#0f766e",
    "#4d7c0f",
    "#475569",
    "#0369a1",
    "#a21caf"
  ];
  var colorOf = (index) => COLORS[index % COLORS.length] ?? COLORS[0];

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

  // src/messages.ts
  var START_PICKING = "startPicking";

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

  // src/popup/main.ts
  var main = document.querySelector("main");
  function show(text, action) {
    const message = h("p", {}, text);
    const button = action && h("button", { type: "button" }, action.label);
    button?.addEventListener("click", () => {
      action?.run().catch((error) => {
        message.textContent = error instanceof Error ? error.message : "うまくいきませんでした。";
      });
    });
    main.replaceChildren(message, ...button ? [button] : []);
  }
  async function startPicking(tabId) {
    const message = { type: START_PICKING };
    try {
      await chrome.tabs.sendMessage(tabId, message);
    } catch {
      await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
      await chrome.tabs.sendMessage(tabId, message);
    }
    window.close();
  }
  async function render() {
    if (await isOutdated()) {
      show("BugBarkが新しくなりました。書きかけの指摘があれば、先に保存してから更新してください。", {
        label: "更新する",
        run: async () => chrome.runtime.reload()
      });
      return;
    }
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const url = tab?.url ? new URL(tab.url) : null;
    if (!tab?.id || !url || !["http:", "https:"].includes(url.protocol)) {
      show("このページでは使えません。Webページを開いてから押してください。");
      return;
    }
    const tabId = tab.id;
    const origins = [`${url.origin}/*`];
    if (await chrome.permissions.contains({ origins })) {
      show(url.host, { label: "指摘を貼る", run: () => startPicking(tabId) });
      return;
    }
    show(`${url.host} では、まだ使えません。許可すると、このサイトにだけ吹き出しを出せます。`, {
      label: "このサイトで使う",
      run: async () => {
        if (await chrome.permissions.request({ origins })) await render();
      }
    });
  }
  var result = document.querySelector("#export-result");
  async function downloadBackup() {
    const { fileName, count, text } = await send("exportBackup", {});
    if (count === 0) {
      result.textContent = "共有済みの指摘が、まだありません。";
      return;
    }
    const href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    h("a", { href, download: fileName }).click();
    result.textContent = `${count}件を ${fileName} に書き出しました。`;
  }
  document.querySelector("#export").addEventListener("click", () => {
    downloadBackup().catch((error) => {
      result.textContent = error instanceof Error ? error.message : "書き出せませんでした。";
    });
  });
  document.querySelector("#settings").addEventListener("click", () => chrome.runtime.openOptionsPage());
  var share = document.querySelector("#share");
  var shareResult = document.querySelector("#share-result");
  var latest = null;
  var sending = null;
  var shared = 0;
  var shownPeople = [];
  var relay = openRelayPort((snapshot) => {
    latest = snapshot;
    renderSharing(snapshot);
  });
  function renderSharing({ status, sharing, problem }) {
    document.querySelector("#relay").textContent = describeStatus(status);
    const { drafts, waiting, people } = sharing;
    const joined = status.state !== "none" && status.state !== "removed";
    document.querySelector("#sharing").hidden = drafts + waiting + shared === 0 && !problem;
    share.hidden = drafts === 0 && sending === null;
    share.disabled = !joined || sending !== null;
    share.textContent = sending === null ? `下書き${drafts}件を共有する` : "共有しています…";
    shareResult.textContent = describeSharing();
    function describeSharing() {
      if (!joined && drafts > 0) return "共有するには、下の「設定とメンバー」で招待コードを入れてください。";
      if (sending !== null) return "";
      if (problem) return problem;
      if (waiting > 0) return `送信待ち${waiting}件。中継につながると、自動で送ります。`;
      return shared > 0 ? `${shared}件を共有しました。` : "";
    }
    renderPeople(people);
  }
  function renderPeople(people) {
    document.querySelector("#people-box").hidden = people.length === 0;
    if (isEqual(people, shownPeople)) return;
    shownPeople = people;
    document.querySelector("#people").replaceChildren(
      ...people.map(({ id, name, color, hidden }) => {
        const box = h("input", { type: "checkbox", checked: !hidden });
        box.addEventListener("change", () => relay.setHidden(id, !box.checked).catch(() => {
        }));
        const mark = h("i");
        mark.style.background = colorOf(color);
        return h("li", {}, h("label", {}, box, mark, name));
      })
    );
  }
  share.addEventListener("click", async () => {
    if (!latest) return;
    sending = latest.sharing.drafts;
    renderSharing(latest);
    try {
      await relay.share();
      shared = sending;
    } catch (error) {
      latest = { ...latest, problem: error instanceof Error ? error.message : "共有できませんでした。" };
    }
    sending = null;
    renderSharing(latest);
  });
  render().catch(() => show("画面を開けませんでした。もう一度押してください。"));
})();
