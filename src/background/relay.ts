import { EMPTY_BOARD, receiveChanges, receiveTeam, setHidden, settle, shareDrafts, summarize, toPost } from "../core/board";
import { currentUserAgentLabel, osName } from "../core/browser";
import { type RelaySnapshot, type RelayStatus, unreachableHelp } from "../core/relay-status";
import { type PortMessage, type PortRequest, RELAY_PORT } from "../relay-port";
import { fromBase64 } from "../sync/bytes";
import { type Connection, connectRelay, RefusedError, UnreachableError } from "../sync/client";
import { decodeInvite, inviteId } from "../sync/invite";
import {
  type Changes,
  type Credentials,
  FORMAT,
  type MemberInfo,
  type Overview,
  type RelayRequestType,
  type Team,
} from "../sync/protocol";
import { changeBoard, onBoardChange, readBoard } from "./board";

const KEY = "relay";
const ALARM = "relay";
const RETRY_DELAYS = [1000, 2000, 5000, 10_000, 30_000];
const OUTDATED = "中継アプリが古いため、指摘を共有できません。中継のPCに、新しい中継アプリを入れてください。";

let credentials: Credentials | null = null;
let status: RelayStatus = { state: "none" };
let overview: Overview | null = null;
let sharing = summarize(EMPTY_BOARD);
let problem: string | null = null;
let connection: Connection | null = null;
let connecting: Promise<void> | null = null;
let failures = 0;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
const ports = new Set<chrome.runtime.Port>();

const snapshot = (): RelaySnapshot => ({ status, overview, sharing, problem });

function publish(): void {
  for (const port of ports) port.postMessage({ snapshot: snapshot() } satisfies PortMessage);
}

const saveTeam = (team: Team, me: MemberInfo) =>
  changeBoard((board) => receiveTeam(board, { ...team, me })).catch(console.error);

/** 前の版の中継は、形の版を伝えてこない */
function checkFormat(format: number | undefined): void {
  if (format === undefined || format < FORMAT) problem = OUTDATED;
  else if (problem === OUTDATED) problem = null;
}

const saveChanges = (changes: Changes) =>
  changeBoard((board) => receiveChanges(board, changes)).catch(console.error);

let sending: Promise<void> = Promise.resolve();

/** 送信待ちの変更を中継に送る（F-10、F-11）。つながっていなければ残し、つながったときにまた送る */
function sendWaiting(): Promise<void> {
  sending = sending.then(async () => {
    const { outbox, team } = await readBoard();
    const current = connection;
    if (!current || !team || problem === OUTDATED || Object.keys(outbox).length === 0) return;
    const { rejected } = await current.request("post", toPost(outbox));
    problem = rejected[0] ? `${rejected.length}件を共有できませんでした。${rejected[0].reason}` : null;
    await changeBoard((board) => settle(board, outbox, rejected));
  }).catch((error: unknown) => {
    // 切れたときは、つなぎ直してから送る
    if (error instanceof UnreachableError) return;
    problem = error instanceof Error ? error.message : "共有できませんでした。";
    publish();
  });
  return sending;
}

/** 下書きを共有する。id がなければ、まとめて全部。つながっていなければ、送信待ちにして終わる */
export async function share(id?: string): Promise<void> {
  if (problem === OUTDATED) throw new Error(OUTDATED);
  problem = null;
  await changeBoard((board) => shareDrafts(board, id));
  await sendWaiting();
  if (problem) throw new Error(problem);
}

/** つながったら、抜けていた分を受け取り、送れていなかった分を送る */
async function catchUp(opened: Connection): Promise<void> {
  if (problem === OUTDATED) return;
  const { relayId, rev } = (await readBoard()).shared;
  await opened.request("sync", { relayId, rev });
  await sendWaiting();
}

function setState(state: "connecting" | "online" | "offline"): void {
  if (!credentials) return;
  const { member, place } = credentials;
  status = { state, member, url: `http://${connection?.address ?? place.addresses[0]}:${place.port}/` };
  if (state !== "online") overview = null;
  publish();
}

async function store(next: Credentials): Promise<void> {
  credentials = next;
  await chrome.storage.local.set({ [KEY]: next });
  // 休止しても、30秒ごとに起きてつなぎ直す
  await chrome.alarms.create(ALARM, { periodInMinutes: 0.5 });
}

function connect(): Promise<void> {
  connecting ??= attempt().finally(() => {
    connecting = null;
  });
  return connecting;
}

async function attempt(): Promise<void> {
  if (!credentials || connection || status.state === "removed") return;
  clearTimeout(retryTimer);
  const used = credentials;
  if (failures === 0) setState("connecting");
  try {
    const opened = await connectRelay({
      place: used.place,
      kind: "device",
      id: used.deviceId,
      secret: fromBase64(used.key),
      onPush: (message) => {
        if (credentials?.deviceId !== used.deviceId) return;
        if (message.push === "overview") {
          overview = message.overview;
          publish();
        } else if (message.push === "welcome") {
          const { member, place } = message;
          checkFormat(message.format);
          if (problem !== OUTDATED) saveTeam(message.team, member);
          store({ ...used, member, place }).then(() => connection && setState("online"), console.error);
        } else if (message.push === "team") {
          if (credentials) saveTeam(message.team, credentials.member);
        } else if (message.push === "changes") {
          saveChanges(message.changes);
        }
      },
      onClose: () => {
        if (connection !== opened || credentials?.deviceId !== used.deviceId) return;
        connection = null;
        setState("offline");
        retryLater();
      },
    });
    if (credentials?.deviceId !== used.deviceId) return opened.close();
    connection = opened;
    failures = 0;
    setState("online");
    catchUp(opened).catch((error: unknown) => {
      if (!(error instanceof UnreachableError)) console.error(error);
    });
  } catch (error) {
    if (credentials?.deviceId !== used.deviceId) return;
    if (error instanceof RefusedError && error.refusal !== "busy") {
      status = { state: "removed", member: used.member, reason: error.message };
      overview = null;
      publish();
      return;
    }
    failures++;
    setState("offline");
    retryLater();
  }
}

function retryLater(): void {
  clearTimeout(retryTimer);
  const delay = RETRY_DELAYS[Math.min(failures, RETRY_DELAYS.length - 1)]!;
  retryTimer = setTimeout(() => connect(), delay);
}

function disconnect(): void {
  clearTimeout(retryTimer);
  const old = connection;
  connection = null;
  overview = null;
  failures = 0;
  old?.close();
}

async function join(code: string): Promise<void> {
  const { address, port, secret } = await decodeInvite(code);
  const invited = await connectRelay({
    place: { addresses: [address], port },
    kind: "invite",
    id: await inviteId(secret),
    secret,
  }).catch((error: unknown) => {
    if (!(error instanceof UnreachableError)) throw error;
    const checks = unreachableHelp(osName(navigator.userAgent)).map((text) => `・${text}`);
    throw new Error(["中継につながりません。次を確かめてください。", ...checks].join("\n"));
  });
  let next: Credentials;
  try {
    next = await invited.request("join", { label: currentUserAgentLabel() });
  } finally {
    invited.close();
  }
  await connecting?.catch(() => undefined);
  disconnect();
  status = { state: "none" };
  await store(next);
  await connect();
}

async function handle(request: PortRequest): Promise<void> {
  if (request.type === "join") return join(request.code);
  if (request.type === "setHidden") {
    await changeBoard((board) => setHidden(board, request.personId, request.hidden));
    return;
  }
  if (request.type === "share") return share();
  if (!connection) throw new Error("中継につながっていません。");
  await connection.request(request.request as RelayRequestType, request.args as never);
}

export function startRelayLink(storageReady: Promise<void>): void {
  const ready = storageReady.then(async () => {
    credentials = ((await chrome.storage.local.get(KEY))[KEY] as Credentials | undefined) ?? null;
    sharing = summarize(await readBoard());
    if (credentials) connect();
  });
  onBoardChange((next, previous) => {
    sharing = summarize(next);
    publish();
    if (next.outbox !== previous.outbox) sendWaiting();
  });
  chrome.alarms.onAlarm.addListener(({ name }) => {
    // 中継の側の都合で送れなかった分も、ここで送り直す
    if (name === ALARM) ready.then(connect).then(sendWaiting);
  });
  // Chromeを開いた直後に、background を起こしてつなぐ
  chrome.runtime.onStartup.addListener(() => {});
  chrome.runtime.onConnect.addListener((port) => {
    // 鍵や招待を扱うので、Webページの中で動く処理からは受け付けない
    const own = chrome.runtime.getURL("").replace(/\/$/, "");
    if (port.name !== RELAY_PORT || port.sender?.origin !== own) return port.disconnect();
    ports.add(port);
    port.onDisconnect.addListener(() => ports.delete(port));
    port.onMessage.addListener((request: PortRequest) => {
      const reply = (message: PortMessage) => ports.has(port) && port.postMessage(message);
      ready
        .then(() => handle(request))
        .then(
          () => reply({ re: request.id, ok: true }),
          (error: unknown) =>
            reply({
              re: request.id,
              ok: false,
              error: error instanceof Error ? error.message : "うまくいきませんでした。",
            }),
        );
    });
    ready.then(() => ports.has(port) && port.postMessage({ snapshot: snapshot() } satisfies PortMessage));
  });
}
