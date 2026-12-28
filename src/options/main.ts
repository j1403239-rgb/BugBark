import { isOutdated, OUTDATED } from "../client";
import { osName } from "../core/browser";
import { formatSites, parseSites } from "../core/config";
import { isEqual } from "../core/equal";
import { describeStatus, formatAgo, type RelaySnapshot, unreachableHelp } from "../core/relay-status";
import type { Config } from "../core/types";
import { openRelayPort } from "../relay-port";
import type { DeviceView, InviteView, MemberView, Overview } from "../sync/protocol";
import { confirmButton } from "../ui/confirm";
import { h } from "../ui/dom";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

let latest: RelaySnapshot | null = null;
let rejoining = false;
let shownMembers = "";
let shownConfig: Config | null = null;
const relay = openRelayPort((snapshot) => {
  latest = snapshot;
  render();
});
isOutdated().then((outdated) => {
  if (outdated) $("status").textContent = OUTDATED;
});
// 「3分前」などの表示を進める
setInterval(render, 30_000);

function render(): void {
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

/** 設定が変わったときだけ書き換える。入力の途中で届いた、関係のない知らせでは消さない */
function renderConfig(config: Config): void {
  if (isEqual(config, shownConfig)) return;
  shownConfig = config;
  $<HTMLInputElement>("product").value = config.product;
  $<HTMLTextAreaElement>("sites").value = formatSites(config.environments);
  $<HTMLInputElement>("query").value = config.pageKeys.query.join(" ");
  $<HTMLInputElement>("hash-route").checked = config.pageKeys.hashRoute;
  $<HTMLInputElement>("branch").value = config.defaultBranch;
}

function readConfig(): Config {
  return {
    product: $<HTMLInputElement>("product").value.trim(),
    environments: parseSites($<HTMLTextAreaElement>("sites").value),
    pageKeys: {
      query: $<HTMLInputElement>("query").value.split(/[\s,、]+/).filter(Boolean),
      hashRoute: $<HTMLInputElement>("hash-route").checked,
    },
    defaultBranch: $<HTMLInputElement>("branch").value.trim(),
  };
}

function showHelp(url: string): void {
  const link = h("a", { href: url, target: "_blank", rel: "noreferrer" }, url);
  $("help").replaceChildren(
    h("div", {}, "つながらないときは、次を確かめてください。"),
    h("ul", {}, ...unreachableHelp(osName(navigator.userAgent)).map((text) => h("li", {}, text))),
    h("div", {}, link, " を開いて「つながりました」と出れば、ネットワークの問題ではありません。"),
  );
}

function renderOverview(overview: Overview): void {
  const now = new Date();
  const total = overview.members.filter(({ devices }) => devices.length > 0).length;
  const waiting = overview.members.reduce((sum, { invites }) => sum + invites.length, 0);
  $("counts").replaceChildren(
    `接続中 ${overview.onlineMembers}人（${overview.onlineDevices}台）`,
    h("small", {}, ` / 参加済み ${total}人・使われていない招待コード ${waiting}件`),
  );
  // 「本当に外す」を押すところで作り直さないよう、変わったときだけ描く
  const key = JSON.stringify([ownId(), overview, overview.members.flatMap(({ devices }) => devices.map((d) => formatAgo(d.since, now)))]);
  if (key === shownMembers) return;
  shownMembers = key;
  $("members").replaceChildren(...overview.members.map((member) => createMember(member, now)));
}

function ownId(): string | null {
  return !latest || latest.status.state === "none" ? null : latest.status.member.id;
}

function createMember(member: MemberView, now: Date): HTMLElement {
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
      !own && confirmButton("メンバーから外す", () => relay.send("removeMember", { memberId: member.id }), problem),
    ),
    ...member.devices.map((device) => createDevice(device, now, problem)),
    ...member.invites.map((invite) => createInvite(invite, problem)),
  );
}

function createDevice(device: DeviceView, now: Date, problem: HTMLElement): HTMLElement {
  const when = formatAgo(device.since, now);
  const state = h(
    "span",
    { className: device.online ? "state on" : "state", title: new Date(device.since).toLocaleString("ja-JP") },
    device.online ? `接続中（${when}から）` : `切断中（最後の接続 ${when}）`,
  );
  return h(
    "div",
    { className: "row device" },
    h("span", { className: "grow" }, state, h("span", { className: "muted" }, `　${device.label}`)),
    confirmButton("このPCを外す", () => relay.send("removeDevice", { deviceId: device.id }), problem),
  );
}

function createInvite({ id, code, expiresAt }: InviteView, problem: HTMLElement): HTMLElement {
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
    revoke,
  );
}

async function run(problem: HTMLElement, task: () => Promise<void>): Promise<boolean> {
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
  const code = $<HTMLInputElement>("code");
  const button = $("join").querySelector("button")!;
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
  const names = $<HTMLTextAreaElement>("names");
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
