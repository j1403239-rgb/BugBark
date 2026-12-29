"use strict";
(() => {
  // src/core/page.ts
  function keepQuery(params, names) {
    const kept = new URLSearchParams();
    for (const name of [...new Set(names)].sort()) {
      for (const value of params.getAll(name)) kept.append(name, value);
    }
    return kept.toString() || null;
  }
  function keepHashRoute(hash2, keys) {
    if (!keys.hashRoute || !hash2.startsWith("#/")) return null;
    const [, route = "", query = ""] = /^#([^?#&;]*)(?:\?([^#]*))?/.exec(hash2) ?? [];
    if (/=|%3d/i.test(route)) return null;
    const kept = keepQuery(new URLSearchParams(query), keys.query);
    return kept ? `${route}?${kept}` : route;
  }
  function toPageRef(href, keys) {
    const url = new URL(href);
    return {
      origin: url.origin,
      path: url.pathname,
      query: keepQuery(url.searchParams, keys.query),
      hashPath: keepHashRoute(url.hash, keys)
    };
  }
  function toCleanLink(page2) {
    const query = page2.query ? `?${page2.query}` : "";
    const hash2 = page2.hashPath ? `#${page2.hashPath}` : "";
    return `${page2.origin}${page2.path}${query}${hash2}`;
  }
  function cleanPage(page2, keys) {
    return toPageRef(toCleanLink(page2), keys);
  }
  function isSamePage(a, b, { environments }) {
    const isKnown = (page2) => environments.some(({ origin }) => origin === page2.origin);
    if (a.origin !== b.origin && !(isKnown(a) && isKnown(b))) return false;
    return toCleanLink({ ...a, origin: "" }) === toCleanLink({ ...b, origin: "" });
  }

  // src/core/annotation.ts
  var KINDS = ["bug", "improve", "good"];
  var MAX_TEXT = 1e4;
  var MAX_TARGETS = 50;
  function findInputProblem(input) {
    if (!input.kind || !KINDS.includes(input.kind)) return "種類を選んでください。";
    if (!input.comment?.trim()) return "コメントを入力してください。";
    const longest = Math.max(...[input.comment, input.steps, input.expected].map((text) => text?.length ?? 0));
    return longest > MAX_TEXT ? `1つの欄に入れられるのは${MAX_TEXT}文字までです。` : null;
  }
  function nextTime(previous, now) {
    return new Date(Math.max(now.getTime(), Date.parse(previous) + 1)).toISOString();
  }
  function upgradeAnnotation(stored) {
    const { target: target2, ...rest } = stored;
    const os = rest.os ?? null;
    const measured = { viewportWidth: rest.viewport.width, os };
    const targets = rest.targets ?? (target2 ? [target2] : []);
    return {
      ...rest,
      os,
      balloon: rest.balloon ?? null,
      targets: targets.map((item) => ({
        ...item,
        area: item.area ?? null,
        text: item.text ?? null,
        measured: item.measured ?? measured
      }))
    };
  }
  function cleanInput(input) {
    const problem2 = findInputProblem(input);
    if (problem2) throw new Error(problem2);
    const cleaned = { kind: input.kind, comment: input.comment.trim() };
    if (input.kind === "bug") {
      const steps = input.steps?.trim();
      const expected = input.expected?.trim();
      if (steps) cleaned.steps = steps;
      if (expected) cleaned.expected = expected;
    }
    return cleaned;
  }
  function createAnnotation(input, context, meta) {
    return {
      id: meta.id,
      ...cleanInput(input),
      createdAt: meta.now,
      updatedAt: meta.now,
      // 画面側の作り間違いで余分なものが混ざっても残らないよう、保存する直前にも絞り込む
      page: cleanPage(context.page, meta.pageKeys),
      branch: meta.branch,
      ...pickEnvironment(context),
      balloon: null,
      targets: pickTargets(context.targets)
    };
  }
  function updateAnnotation(current, input, targets, now, environment) {
    const { steps: _steps, expected: _expected, ...rest } = current;
    return {
      ...rest,
      ...environment && pickEnvironment(environment),
      ...cleanInput(input),
      targets: pickTargets(targets),
      updatedAt: now
    };
  }
  function moveBalloon(current, balloon, now) {
    return { ...current, balloon: pickPoint(balloon), updatedAt: now };
  }
  function pickPoint({ x, y }) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error("吹き出しの位置が正しくありません。");
    return { x: Math.round(x), y: Math.round(y) };
  }
  function pickEnvironment({ viewport, browser, os }) {
    return { viewport: pickSize(viewport), browser, os };
  }
  function pickSize(size2) {
    return { width: Math.round(size2.width), height: Math.round(size2.height) };
  }
  function pickTargets(targets) {
    if (targets.length === 0) throw new Error("指摘する要素を選んでください。");
    if (targets.length > MAX_TARGETS) throw new Error(`1つの指摘で選べる場所は${MAX_TARGETS}か所までです。`);
    return targets.map(pickTarget);
  }
  function pickTarget(target2) {
    return {
      selectors: [...target2.selectors],
      tag: target2.tag,
      textHash: target2.textHash,
      size: pickSize(target2.size),
      offset: { x: target2.offset.x, y: target2.offset.y },
      area: target2.area && {
        x: target2.area.x,
        y: target2.area.y,
        width: target2.area.width,
        height: target2.area.height
      },
      text: target2.text && {
        start: target2.text.start,
        end: target2.text.end,
        length: target2.text.length,
        margin: {
          left: target2.text.margin.left,
          top: target2.text.margin.top,
          right: target2.text.margin.right,
          bottom: target2.text.margin.bottom
        }
      },
      image: target2.image && {
        srcHash: target2.image.srcHash,
        naturalSize: pickSize(target2.image.naturalSize)
      },
      measured: {
        viewportWidth: Math.round(target2.measured.viewportWidth),
        os: target2.measured.os
      },
      siblings: target2.siblings.map(({ depth, index, count, selfHash, prevHash, nextHash }) => ({
        depth,
        index,
        count,
        selfHash,
        prevHash,
        nextHash
      }))
    };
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

  // src/core/permission.ts
  function canModify(author, me) {
    return me !== "" && author === me;
  }

  // src/core/board.ts
  var EMPTY_BOARD = {
    drafts: [],
    outbox: {},
    shared: { relayId: null, rev: 0, items: {} },
    team: null,
    balloons: {},
    hidden: [],
    itemHidden: {}
  };
  var GONE = "この指摘は、すでに消されています。";
  var ownId = ({ team }) => team?.me.id ?? "me";
  function addDraft(board, annotation) {
    const next = { ...board, drafts: [...board.drafts, annotation] };
    return board.hidden.includes(ownId(board)) ? setItemsHidden(next, [annotation.id], false) : next;
  }
  function findMine(board, id) {
    const draft = board.drafts.find((annotation) => annotation.id === id);
    if (draft) return draft;
    if (id in board.outbox) return board.outbox[id] ?? fail(GONE);
    const item = board.shared.items[id];
    if (!item) return fail(GONE);
    return canModify(item.author, ownId(board)) ? item.annotation : fail("ほかの人の指摘は変えられません。");
  }
  function replaceMine(board, annotation) {
    const { id } = findMine(board, annotation.id);
    if (board.drafts.some((draft) => draft.id === id)) {
      return { ...board, drafts: board.drafts.map((draft) => draft.id === id ? annotation : draft) };
    }
    return { ...board, outbox: { ...board.outbox, [id]: annotation } };
  }
  function removeMine(board, id) {
    findMine(board, id);
    if (board.drafts.some((draft) => draft.id === id)) {
      return { ...board, drafts: board.drafts.filter((draft) => draft.id !== id) };
    }
    return { ...board, outbox: { ...board.outbox, [id]: null } };
  }
  function isOthers(board, id) {
    const item = board.shared.items[id];
    return item !== void 0 && !canModify(item.author, ownId(board));
  }
  function moveView(board, id, balloon) {
    return { ...board, balloons: { ...board.balloons, [id]: pickPoint(balloon) } };
  }
  function setHidden(board, personId, hidden) {
    const others = board.hidden.filter((id) => id !== personId);
    const authors = authorsOf(board);
    const rest = Object.entries(board.itemHidden).filter(([id]) => authors.get(id) !== personId);
    return { ...board, hidden: hidden ? [...others, personId] : others, itemHidden: Object.fromEntries(rest) };
  }
  function setItemsHidden(board, ids, hidden) {
    const authors = authorsOf(board);
    const itemHidden = { ...board.itemHidden };
    for (const id of ids) {
      const author = authors.get(id);
      if (author === void 0) continue;
      if (board.hidden.includes(author) === hidden) delete itemHidden[id];
      else itemHidden[id] = hidden;
    }
    return { ...board, itemHidden };
  }
  var authorsOf = (board) => new Map(allEntries(board).map(({ author, annotation }) => [annotation.id, author]));
  function shareDrafts(board, id) {
    const { team } = board;
    if (!team) return fail("先に「設定とメンバー」で、チームに参加してください。");
    const chosen = board.drafts.filter((draft) => id === void 0 || draft.id === id);
    if (chosen.length === 0) return board;
    const cleaned = chosen.map((draft) => ({ ...draft, page: cleanPage(draft.page, team.config.pageKeys) }));
    const added = Object.fromEntries(cleaned.map((draft) => [draft.id, draft]));
    return {
      ...board,
      drafts: board.drafts.filter((draft) => !chosen.includes(draft)),
      outbox: { ...board.outbox, ...added }
    };
  }
  function toPost(outbox) {
    const entries = Object.entries(outbox);
    return {
      annotations: entries.flatMap(([, annotation]) => annotation ?? []),
      deleted: entries.flatMap(([id, annotation]) => annotation ? [] : [id])
    };
  }
  function settle(board, sent, rejected) {
    const isSettled = (id) => id in sent && isEqual(board.outbox[id], sent[id]);
    const returned = rejected.flatMap(({ id }) => {
      const annotation = isSettled(id) && !board.shared.items[id] ? sent[id] : null;
      return annotation ? [annotation] : [];
    });
    return {
      ...board,
      drafts: returned.length > 0 ? [...board.drafts, ...returned] : board.drafts,
      outbox: Object.fromEntries(Object.entries(board.outbox).filter(([id]) => !isSettled(id)))
    };
  }
  function receiveTeam(board, team) {
    if (isEqual(board.team, team)) return board;
    const next = { ...board, team };
    const isSameRelay = board.shared.relayId === team.relayId;
    if (!isSameRelay) {
      next.shared = { relayId: team.relayId, rev: 0, items: {} };
      next.balloons = {};
      next.hidden = [];
      next.itemHidden = {};
    }
    if (!board.team || isSameRelay && board.team.me.id === team.me.id) return next;
    const waiting = toPost(board.outbox).annotations.filter(({ id }) => !(id in next.shared.items));
    next.drafts = [...board.drafts, ...waiting];
    next.outbox = {};
    return next;
  }
  function receiveChanges(board, changes) {
    if (changes.relayId !== board.shared.relayId) return board;
    const items = changes.full ? {} : { ...board.shared.items };
    for (const item of changes.items) items[item.annotation.id] = item;
    for (const id of changes.deleted) delete items[id];
    const next = { ...board, shared: { relayId: changes.relayId, rev: changes.rev, items } };
    const authors = authorsOf(next);
    return {
      ...next,
      balloons: keep(board.balloons, (id) => id in items),
      itemHidden: keep(board.itemHidden, (id) => authors.has(id))
    };
  }
  function keep(record2, isKept) {
    const kept = Object.entries(record2).filter(([id]) => isKept(id));
    return kept.length < Object.keys(record2).length ? Object.fromEntries(kept) : record2;
  }
  function allEntries(board) {
    const me = ownId(board);
    const own = (annotation, stage) => ({ author: me, annotation, stage });
    const drafts = new Set(board.drafts.map(({ id }) => id));
    return [
      ...Object.entries(board.shared.items).filter(([id]) => !(id in board.outbox) && !drafts.has(id)).map(([, item]) => ({ ...item, stage: "shared" })),
      ...toPost(board.outbox).annotations.map((annotation) => own(annotation, "waiting")),
      ...board.drafts.map((annotation) => own(annotation, "draft"))
    ];
  }
  function personOf({ team }, id) {
    const known = team?.members.find((member) => member.id === id);
    return known ?? { id, name: team ? "名前の分からない人" : "", color: 0 };
  }
  function entriesOn(board, page2, config) {
    return allEntries(board).filter(
      ({ annotation }) => isSamePage(cleanPage(annotation.page, config.pageKeys), page2, config)
    );
  }
  function listPeople(board, entries) {
    if (!board.team) return [];
    const authors = [...new Set(entries.map(({ author }) => author))];
    const order = new Map(board.team.members.map(({ id }, i) => [id, i]));
    authors.sort((a, b) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity));
    return authors.map((id) => personOf(board, id));
  }
  var peopleOn = (board, page2, config) => listPeople(board, entriesOn(board, page2, config));
  function listFor(board, page2, config) {
    return entriesOn(board, page2, config).sort((a, b) => compare(a.annotation, b.annotation)).map(({ author, annotation, stage }) => {
      const mine = canModify(author, ownId(board));
      const moved = mine ? void 0 : board.balloons[annotation.id];
      return {
        annotation: moved ? { ...annotation, balloon: moved } : annotation,
        author: personOf(board, author),
        stage,
        mine,
        canShare: stage === "draft" && board.team !== null,
        hidden: board.itemHidden[annotation.id] ?? board.hidden.includes(author)
      };
    });
  }
  function summarize(board) {
    return {
      drafts: board.drafts.length,
      waiting: Object.keys(board.outbox).length,
      shared: Object.keys(board.shared.items).length,
      people: listPeople(board, allEntries(board)).map((person) => ({
        ...person,
        hidden: board.hidden.includes(person.id)
      })),
      config: board.team?.config ?? null
    };
  }
  function compare(a, b) {
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  }
  function fail(message) {
    throw new Error(message);
  }

  // src/core/config.ts
  function parseConfig(raw) {
    const root = isRecord(raw) ? raw : {};
    const keys = isRecord(root.pageKeys) ? root.pageKeys : {};
    return {
      product: readText(root.product),
      defaultBranch: readText(root.defaultBranch) || "main",
      environments: list(root.environments).flatMap((item) => {
        const origin = isRecord(item) ? toOrigin(readText(item.origin)) : null;
        return isRecord(item) && origin ? [{ name: readText(item.name), origin }] : [];
      }),
      pageKeys: {
        query: [...new Set(list(keys.query).map(readText).filter(Boolean))],
        hashRoute: keys.hashRoute === true
      }
    };
  }
  function toOrigin(url) {
    if (!URL.canParse(url)) return null;
    const { origin, protocol } = new URL(url);
    return protocol === "http:" || protocol === "https:" ? origin : null;
  }
  var readText = (value) => typeof value === "string" ? value.trim().slice(0, 200) : "";
  var list = (value) => Array.isArray(value) ? value : [];
  function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }

  // src/core/parse.ts
  var ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  var HASH = /^sha256:[0-9a-f]{64}$/;
  function parseAnnotation(raw, keys) {
    const item = record(raw);
    return {
      id: matching(item.id, ID),
      ...cleanInput({
        kind: item.kind,
        comment: string(item.comment),
        steps: optional(item.steps, string),
        expected: optional(item.expected, string)
      }),
      createdAt: date(item.createdAt),
      updatedAt: date(item.updatedAt),
      page: page(item.page, keys),
      branch: short(item.branch),
      viewport: size(item.viewport),
      browser: short(item.browser),
      os: nullable(item.os, short),
      balloon: nullable(item.balloon, point),
      targets: list2(item.targets, 1, MAX_TARGETS).map(target)
    };
  }
  function page(raw, keys) {
    const { origin, path, query, hashPath } = record(raw);
    const site = toOrigin(string(origin));
    if (!site || !string(path).startsWith("/")) return fail2();
    return cleanPage(
      { origin: site, path: string(path), query: nullable(query, string), hashPath: nullable(hashPath, string) },
      keys
    );
  }
  function target(raw) {
    const item = record(raw);
    const measured = record(item.measured);
    return {
      selectors: list2(item.selectors, 1, 20).map(string),
      tag: short(item.tag),
      textHash: hash(item.textHash),
      size: size(item.size),
      offset: point(item.offset),
      area: nullable(item.area, area),
      text: nullable(item.text, textRange),
      image: nullable(item.image, image),
      measured: { viewportWidth: number(measured.viewportWidth), os: nullable(measured.os, short) },
      siblings: list2(item.siblings, 0, 100).map(sibling)
    };
  }
  function sibling(raw) {
    const { depth, index, count, selfHash, prevHash, nextHash } = record(raw);
    return {
      depth: number(depth),
      index: number(index),
      count: number(count),
      selfHash: hash(selfHash),
      prevHash: hash(prevHash),
      nextHash: hash(nextHash)
    };
  }
  function image(raw) {
    const { srcHash, naturalSize } = record(raw);
    return { srcHash: hash(srcHash), naturalSize: size(naturalSize) };
  }
  function area(raw) {
    return { ...point(raw), ...size(raw) };
  }
  function textRange(raw) {
    const { start, end, length, margin } = record(raw);
    const { left, top, right, bottom } = record(margin);
    return {
      start: number(start),
      end: number(end),
      length: number(length),
      margin: { left: number(left), top: number(top), right: number(right), bottom: number(bottom) }
    };
  }
  function point(raw) {
    const { x, y } = record(raw);
    return { x: number(x), y: number(y) };
  }
  function size(raw) {
    const { width, height } = record(raw);
    return { width: number(width), height: number(height) };
  }
  var hash = (value) => nullable(value, (text) => matching(text, HASH));
  function short(value) {
    const text = string(value);
    return text.length <= 200 ? text : fail2();
  }
  function string(value) {
    return typeof value === "string" && value.length <= 2e4 ? value : fail2();
  }
  function matching(value, pattern) {
    return pattern.test(string(value)) ? value : fail2();
  }
  function number(value) {
    return typeof value === "number" && Number.isFinite(value) ? value : fail2();
  }
  function date(value) {
    const time = Date.parse(string(value));
    return Number.isNaN(time) ? fail2() : new Date(time).toISOString();
  }
  function list2(value, min, max) {
    return Array.isArray(value) && value.length >= min && value.length <= max ? value : fail2();
  }
  function record(value) {
    return typeof value === "object" && value !== null ? value : fail2();
  }
  var nullable = (value, read2) => value === null || value === void 0 ? null : read2(value);
  var optional = (value, read2) => value === void 0 ? void 0 : read2(value);
  function fail2() {
    throw new Error("指摘のデータの形が正しくありません。拡張機能と中継を、同じ版にそろえてください。");
  }

  // src/core/backup.ts
  function buildBackup(board, { product, pageKeys }) {
    const annotations = Object.values(board.shared.items).sort((a, b) => compare(a.annotation, b.annotation)).map(({ author, annotation }) => {
      const { id, ...rest } = parseAnnotation(annotation, pageKeys);
      return { id, author: personOf(board, author).name, ...rest };
    });
    return { schemaVersion: 1, product, annotations };
  }
  function serializeBackup(backup) {
    return `${JSON.stringify(backup, null, 2)}
`;
  }
  function backupFileName(product) {
    const name = product.replace(/[^\p{L}\p{N}_.-]+/gu, "-").replace(/^[-.]+|[-.]+$/g, "");
    return name ? `bugbark-${name}.json` : "bugbark.json";
  }

  // src/background/board.ts
  var KEYS = Object.keys(EMPTY_BOARD);
  var listeners = [];
  var queue = Promise.resolve();
  function enqueue(task) {
    const run = queue.then(task);
    queue = run.catch(() => void 0);
    return run;
  }
  async function read() {
    const { drafts, ...rest } = await chrome.storage.local.get(KEYS);
    return { ...EMPTY_BOARD, ...rest, drafts: (drafts?.annotations ?? []).map(upgradeAnnotation) };
  }
  var readBoard = () => enqueue(read);
  function changeBoard(edit) {
    return enqueue(async () => {
      const previous = await read();
      const next = edit(previous);
      const changed = KEYS.filter((key) => next[key] !== previous[key]);
      if (changed.length === 0) return next;
      const values = changed.map((key) => [
        key,
        key === "drafts" ? { schemaVersion: 1, annotations: next.drafts } : next[key]
      ]);
      await chrome.storage.local.set(Object.fromEntries(values));
      for (const listener of listeners) listener(next, previous);
      return next;
    });
  }
  function onBoardChange(listener) {
    listeners.push(listener);
  }

  // src/messages.ts
  var TOGGLE_DISPLAY = "toggleDisplay";
  var BOARD_CHANGED = "boardChanged";

  // src/background/menu.ts
  async function syncMenu(sites) {
    await chrome.contextMenus.removeAll();
    if (sites.length === 0) return;
    chrome.contextMenus.create({
      id: "toggle-display",
      title: "BugBarkの表示をON/OFF",
      contexts: ["all"],
      documentUrlPatterns: sites
    });
  }
  function listenMenu() {
    chrome.contextMenus.onClicked.addListener((_info, tab) => {
      if (tab?.id === void 0) return;
      chrome.tabs.sendMessage(tab.id, { type: TOGGLE_DISPLAY }).catch(() => void 0);
    });
  }

  // src/core/browser.ts
  function browserName(userAgent) {
    const edge = /Edg\/(\d+)/.exec(userAgent);
    if (edge) return `Edge ${edge[1]}`;
    const chrome2 = /Chrome\/(\d+)/.exec(userAgent);
    return chrome2 ? `Chrome ${chrome2[1]}` : "Chrome";
  }
  function osName(userAgent) {
    if (userAgent.includes("Windows")) return "Windows";
    if (userAgent.includes("Mac OS X")) return "macOS";
    if (userAgent.includes("CrOS")) return "ChromeOS";
    return userAgent.includes("Linux") ? "Linux" : null;
  }
  function currentUserAgentLabel() {
    return [osName(navigator.userAgent), browserName(navigator.userAgent)].filter(Boolean).join(" / ");
  }

  // src/core/relay-status.ts
  function unreachableHelp(os) {
    return [
      "中継を入れたPCが起動しているか",
      "このPCが、中継のPCと同じネットワーク（Wi-Fiなど）につながっているか",
      ...os === "macOS" ? ["Macの「システム設定 > プライバシーとセキュリティ > ローカルネットワーク」で、Chromeがオンになっているか"] : []
    ];
  }

  // src/relay-port.ts
  var RELAY_PORT = "relay";

  // src/sync/bytes.ts
  function randomBytes(length) {
    return crypto.getRandomValues(new Uint8Array(length));
  }
  function concat(...parts) {
    const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let offset = 0;
    for (const part of parts) {
      result.set(part, offset);
      offset += part.length;
    }
    return result;
  }
  function utf8(text) {
    return new Uint8Array(new TextEncoder().encode(text));
  }
  async function sha256(data) {
    return new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  }
  function toBase64(data) {
    return btoa(String.fromCharCode(...data));
  }
  function fromBase64(text) {
    return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
  }
  function toHex(data) {
    return [...data].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  var ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  function fromBase32(text) {
    const normalized = text.toUpperCase().replace(/O/g, "0").replace(/[IL]/g, "1");
    let bits = "";
    for (const char of normalized) {
      const value = ALPHABET.indexOf(char);
      if (value < 0) return null;
      bits += value.toString(2).padStart(5, "0");
    }
    return Uint8Array.from(bits.match(/.{8}/g) ?? [], (chunk) => Number.parseInt(chunk, 2));
  }

  // src/sync/channel.ts
  var CURVE = { name: "ECDH", namedCurve: "P-256" };
  async function createEphemeral() {
    const pair = await crypto.subtle.generateKey(CURVE, false, ["deriveBits"]);
    const publicKey = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
    return {
      nonce: toBase64(randomBytes(16)),
      publicKey: toBase64(publicKey),
      privateKey: pair.privateKey
    };
  }
  async function openChannel(role, secret, hello, reply, privateKey) {
    const theirs = fromBase64(role === "client" ? reply.publicKey : hello.publicKey);
    const publicKey = await crypto.subtle.importKey("raw", theirs, CURVE, false, []);
    const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: publicKey }, privateKey, 256);
    const material = concat(new Uint8Array(shared), secret);
    const salt = await sha256(
      utf8(
        [hello.v, hello.kind, hello.id, hello.nonce, hello.publicKey, reply.nonce, reply.publicKey].join("|")
      )
    );
    const base = await crypto.subtle.importKey("raw", material, "HKDF", false, ["deriveKey"]);
    const derive = (direction) => crypto.subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt, info: utf8(`bugbark/1/${direction}`) },
      base,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
    const [toRelay, toClient] = await Promise.all([derive("to-relay"), derive("to-client")]);
    return role === "client" ? new Channel(toRelay, toClient) : new Channel(toClient, toRelay);
  }
  var Channel = class {
    constructor(sendKey, receiveKey) {
      this.sendKey = sendKey;
      this.receiveKey = receiveKey;
    }
    sendKey;
    receiveKey;
    sent = 0;
    received = 0;
    async seal(message) {
      const iv = counter(this.sent++);
      const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, this.sendKey, utf8(JSON.stringify(message)));
      return new Uint8Array(data);
    }
    /** 書き換え、順番の入れ替え、送り直しがあれば失敗する */
    async open(data) {
      const iv = counter(this.received++);
      const text = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, this.receiveKey, data);
      return JSON.parse(new TextDecoder().decode(text));
    }
  };
  function counter(value) {
    const iv = new Uint8Array(12);
    new DataView(iv.buffer).setBigUint64(4, BigInt(value));
    return iv;
  }
  function createQueue(onError) {
    let tail = Promise.resolve();
    return (task) => {
      tail = tail.then(task).catch(onError);
    };
  }

  // src/sync/protocol.ts
  var MAX_MESSAGE = 8 * 1024 * 1024;
  var FORMAT = 2;
  var PING_INTERVAL = 2e4;
  var SILENCE_LIMIT = 5e4;
  var REFUSALS = {
    unknown: "この中継では使えない招待コードです。管理者に、新しいコードを出してもらってください。",
    used: "この招待コードは使用済みです。自分で使った覚えがなければ、すぐ管理者に伝えてください。",
    expired: "この招待コードは期限切れです。管理者に、新しいコードを出してもらってください。",
    revoked: "この招待コードは取り消されています。管理者に、新しいコードを出してもらってください。",
    removed: "このPCは、中継に登録されていません。管理者が外したか、中継が新しくなっています。新しい招待コードで参加してください。",
    busy: "中継が混み合っています。少し待ってから、もう一度試してください。"
  };

  // src/sync/client.ts
  var RefusedError = class extends Error {
    constructor(refusal) {
      super(REFUSALS[refusal]);
      this.refusal = refusal;
    }
    refusal;
  };
  var UnreachableError = class extends Error {
    constructor() {
      super("中継につながりません。");
    }
  };
  var CONNECT_TIMEOUT = 4e3;
  async function connectRelay(options) {
    for (const address of options.place.addresses) {
      try {
        return await connectTo(address, options);
      } catch (error) {
        if (error instanceof RefusedError) throw error;
      }
    }
    throw new UnreachableError();
  }
  async function connectTo(address, options) {
    const { place, kind, id, secret } = options;
    const ephemeral = await createEphemeral();
    const hello = { v: 1, kind, id, nonce: ephemeral.nonce, publicKey: ephemeral.publicKey };
    const socket = new WebSocket(`ws://${address}:${place.port}/`);
    socket.binaryType = "arraybuffer";
    return new Promise((resolve, reject) => {
      const waiting = /* @__PURE__ */ new Map();
      let channel = null;
      let nextId = 1;
      let lastHeard = Date.now();
      let beat;
      const fail3 = (error) => {
        reject(error instanceof Error ? error : new UnreachableError());
        socket.close();
      };
      const timeout = setTimeout(() => fail3(new UnreachableError()), CONNECT_TIMEOUT);
      const sending2 = createQueue(() => socket.close());
      const receiving = createQueue(fail3);
      const connection2 = {
        address,
        request: (type, args) => new Promise((done, failed) => {
          if (!channel || socket.readyState !== WebSocket.OPEN) return failed(new UnreachableError());
          const requestId = nextId++;
          waiting.set(requestId, { resolve: done, reject: failed });
          sending2(async () => socket.send(await channel.seal({ id: requestId, type, ...args })));
        }),
        close: () => socket.close()
      };
      socket.onopen = () => socket.send(JSON.stringify(hello));
      socket.onmessage = ({ data }) => receiving(async () => {
        lastHeard = Date.now();
        if (!channel) {
          const reply = JSON.parse(String(data));
          if (reply.refusal in REFUSALS) throw new RefusedError(reply.refusal);
          channel = await openChannel("client", secret, hello, reply, ephemeral.privateKey);
          connection2.request("ping", {}).then(() => {
            clearTimeout(timeout);
            beat = setInterval(() => {
              if (Date.now() - lastHeard > SILENCE_LIMIT) socket.close();
              else connection2.request("ping", {}).catch(() => {
              });
            }, PING_INTERVAL);
            resolve(connection2);
          }, fail3);
          return;
        }
        const message = await channel.open(new Uint8Array(data));
        if ("push" in message) return options.onPush?.(message);
        const request = waiting.get(message.re);
        waiting.delete(message.re);
        if (message.ok) request?.resolve(message.value);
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

  // src/sync/invite.ts
  var VERSION = 1;
  var LENGTH = 20;
  var SECRET_START = 7;
  async function decodeInvite(text) {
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
      port: body[5] << 8 | body[6],
      secret: body.slice(SECRET_START)
    };
  }
  async function inviteId(secret) {
    return toHex((await sha256(concat(utf8("bugbark invite "), secret))).subarray(0, 8));
  }

  // src/background/relay.ts
  var KEY = "relay";
  var ALARM = "relay";
  var RETRY_DELAYS = [1e3, 2e3, 5e3, 1e4, 3e4];
  var OUTDATED2 = "中継アプリが古いため、指摘を共有できません。中継のPCに、新しい中継アプリを入れてください。";
  var credentials = null;
  var status = { state: "none" };
  var overview = null;
  var sharing = summarize(EMPTY_BOARD);
  var problem = null;
  var connection = null;
  var connecting = null;
  var failures = 0;
  var retryTimer;
  var ports = /* @__PURE__ */ new Set();
  var snapshot = () => ({ status, overview, sharing, problem });
  function publish() {
    for (const port of ports) port.postMessage({ snapshot: snapshot() });
  }
  var saveTeam = (team, me) => changeBoard((board) => receiveTeam(board, { ...team, me })).catch(console.error);
  function checkFormat(format) {
    if (format === void 0 || format < FORMAT) problem = OUTDATED2;
    else if (problem === OUTDATED2) problem = null;
  }
  var saveChanges = (changes) => changeBoard((board) => receiveChanges(board, changes)).catch(console.error);
  var sending = Promise.resolve();
  function sendWaiting() {
    sending = sending.then(async () => {
      const { outbox, team } = await readBoard();
      const current = connection;
      if (!current || !team || problem === OUTDATED2 || Object.keys(outbox).length === 0) return;
      const { rejected } = await current.request("post", toPost(outbox));
      problem = rejected[0] ? `${rejected.length}件を共有できませんでした。${rejected[0].reason}` : null;
      await changeBoard((board) => settle(board, outbox, rejected));
    }).catch((error) => {
      if (error instanceof UnreachableError) return;
      problem = error instanceof Error ? error.message : "共有できませんでした。";
      publish();
    });
    return sending;
  }
  async function share(id) {
    if (problem === OUTDATED2) throw new Error(OUTDATED2);
    problem = null;
    await changeBoard((board) => shareDrafts(board, id));
    await sendWaiting();
    if (problem) throw new Error(problem);
  }
  async function catchUp(opened) {
    if (problem === OUTDATED2) return;
    const { relayId, rev } = (await readBoard()).shared;
    await opened.request("sync", { relayId, rev });
    await sendWaiting();
  }
  function setState(state) {
    if (!credentials) return;
    const { member, place } = credentials;
    status = { state, member, url: `http://${connection?.address ?? place.addresses[0]}:${place.port}/` };
    if (state !== "online") overview = null;
    publish();
  }
  async function store(next) {
    credentials = next;
    await chrome.storage.local.set({ [KEY]: next });
    await chrome.alarms.create(ALARM, { periodInMinutes: 0.5 });
  }
  function connect() {
    connecting ??= attempt().finally(() => {
      connecting = null;
    });
    return connecting;
  }
  async function attempt() {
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
            if (problem !== OUTDATED2) saveTeam(message.team, member);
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
        }
      });
      if (credentials?.deviceId !== used.deviceId) return opened.close();
      connection = opened;
      failures = 0;
      setState("online");
      catchUp(opened).catch((error) => {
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
  function retryLater() {
    clearTimeout(retryTimer);
    const delay = RETRY_DELAYS[Math.min(failures, RETRY_DELAYS.length - 1)];
    retryTimer = setTimeout(() => connect(), delay);
  }
  function disconnect() {
    clearTimeout(retryTimer);
    const old = connection;
    connection = null;
    overview = null;
    failures = 0;
    old?.close();
  }
  async function join(code) {
    const { address, port, secret } = await decodeInvite(code);
    const invited = await connectRelay({
      place: { addresses: [address], port },
      kind: "invite",
      id: await inviteId(secret),
      secret
    }).catch((error) => {
      if (!(error instanceof UnreachableError)) throw error;
      const checks = unreachableHelp(osName(navigator.userAgent)).map((text) => `・${text}`);
      throw new Error(["中継につながりません。次を確かめてください。", ...checks].join("\n"));
    });
    let next;
    try {
      next = await invited.request("join", { label: currentUserAgentLabel() });
    } finally {
      invited.close();
    }
    await connecting?.catch(() => void 0);
    disconnect();
    status = { state: "none" };
    await store(next);
    await connect();
  }
  async function handle(request) {
    if (request.type === "join") return join(request.code);
    if (request.type === "setHidden") {
      await changeBoard((board) => setHidden(board, request.personId, request.hidden));
      return;
    }
    if (request.type === "share") return share();
    if (!connection) throw new Error("中継につながっていません。");
    await connection.request(request.request, request.args);
  }
  function startRelayLink(storageReady) {
    const ready = storageReady.then(async () => {
      credentials = (await chrome.storage.local.get(KEY))[KEY] ?? null;
      sharing = summarize(await readBoard());
      if (credentials) connect();
    });
    onBoardChange((next, previous) => {
      sharing = summarize(next);
      publish();
      if (next.outbox !== previous.outbox) sendWaiting();
    });
    chrome.alarms.onAlarm.addListener(({ name }) => {
      if (name === ALARM) ready.then(connect).then(sendWaiting);
    });
    chrome.runtime.onStartup.addListener(() => {
    });
    chrome.runtime.onConnect.addListener((port) => {
      const own = chrome.runtime.getURL("").replace(/\/$/, "");
      if (port.name !== RELAY_PORT || port.sender?.origin !== own) return port.disconnect();
      ports.add(port);
      port.onDisconnect.addListener(() => ports.delete(port));
      port.onMessage.addListener((request) => {
        const reply = (message) => ports.has(port) && port.postMessage(message);
        ready.then(() => handle(request)).then(
          () => reply({ re: request.id, ok: true }),
          (error) => reply({
            re: request.id,
            ok: false,
            error: error instanceof Error ? error.message : "うまくいきませんでした。"
          })
        );
      });
      ready.then(() => ports.has(port) && port.postMessage({ snapshot: snapshot() }));
    });
  }

  // src/background/sites.ts
  var SCRIPT_ID = "bugbark";
  var FILES = ["content.js"];
  async function allowedSites() {
    return (await chrome.permissions.getAll()).origins ?? [];
  }
  var queue2 = Promise.resolve();
  function syncSites() {
    const run = queue2.then(async () => {
      const matches = await allowedSites();
      await syncMenu(matches);
      const registered = await chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] });
      if (matches.length === 0) {
        if (registered.length > 0) await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] });
        return;
      }
      const script = { id: SCRIPT_ID, matches, js: FILES, runAt: "document_idle" };
      if (registered.length > 0) await chrome.scripting.updateContentScripts([script]);
      else await chrome.scripting.registerContentScripts([script]);
    });
    queue2 = run.catch(() => void 0);
    return run;
  }
  async function openTabs(url) {
    if (url.length === 0) return [];
    return (await chrome.tabs.query({ url })).flatMap(({ id }) => id ?? []);
  }
  async function startOnOpenTabs(sites) {
    const tabs = await openTabs(sites ?? await allowedSites());
    await Promise.allSettled(
      tabs.map((tabId) => chrome.scripting.executeScript({ target: { tabId }, files: FILES }))
    );
  }
  async function restoreSites() {
    const registered = await chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] });
    if (registered.length > 0) return;
    await syncSites();
    await startOnOpenTabs();
  }
  async function notifyPages() {
    const tabs = await openTabs(await allowedSites());
    await Promise.allSettled(tabs.map((tabId) => chrome.tabs.sendMessage(tabId, { type: BOARD_CHANGED })));
  }

  // src/background/main.ts
  var storageLocked = chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
  startRelayLink(storageLocked);
  listenMenu();
  onBoardChange(() => notifyPages().catch(console.error));
  restoreSites().catch(console.error);
  var packaged;
  async function configOf(board) {
    packaged ??= fetch(chrome.runtime.getURL("config.json")).then((response) => response.json()).then(parseConfig);
    return board.team?.config ?? packaged;
  }
  async function sha2562(text) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0"));
    return `sha256:${hex.join("")}`;
  }
  async function exportBackup() {
    const board = await readBoard();
    const config = await configOf(board);
    const backup = buildBackup(board, config);
    return {
      fileName: backupFileName(config.product),
      count: backup.annotations.length,
      text: serializeBackup(backup)
    };
  }
  async function editMine(id, edit) {
    const board = await changeBoard((current) => {
      const mine = findMine(current, id);
      return replaceMine(current, edit(mine, nextTime(mine.updatedAt, /* @__PURE__ */ new Date())));
    });
    return findMine(board, id);
  }
  async function handle2(message, sender) {
    await storageLocked;
    switch (message.type) {
      case "getVersion":
        return "0.3.6";
      case "getSession": {
        const board = await readBoard();
        return { joined: board.team !== null, config: await configOf(board) };
      }
      case "hash":
        return Promise.all(message.texts.map(sha2562));
      case "listAnnotations": {
        if (new URL(sender.url ?? "").origin !== message.page.origin) throw new Error("このページの指摘ではありません。");
        const board = await readBoard();
        const config = await configOf(board);
        return { items: listFor(board, message.page, config), people: peopleOn(board, message.page, config) };
      }
      case "setHidden":
        await changeBoard((board) => setHidden(board, message.personId, message.hidden));
        return null;
      case "setItemsHidden":
        await changeBoard((board) => setItemsHidden(board, message.ids, message.hidden));
        return null;
      case "createDraft": {
        const { defaultBranch, pageKeys } = await configOf(await readBoard());
        const annotation = createAnnotation(message.input, message.context, {
          id: crypto.randomUUID(),
          now: (/* @__PURE__ */ new Date()).toISOString(),
          branch: defaultBranch,
          pageKeys
        });
        await changeBoard((board) => addDraft(board, annotation));
        return annotation;
      }
      case "updateAnnotation": {
        const { id, input, targets, environment } = message;
        return editMine(id, (current, now) => updateAnnotation(current, input, targets, now, environment));
      }
      case "moveBalloon": {
        const { id, balloon } = message;
        if (isOthers(await readBoard(), id)) await changeBoard((board) => moveView(board, id, balloon));
        else await editMine(id, (current, now) => moveBalloon(current, balloon, now));
        return null;
      }
      case "deleteAnnotation":
        await changeBoard((board) => removeMine(board, message.id));
        return null;
      case "shareDraft":
        await share(message.id);
        return null;
      case "exportBackup":
        if (!sender.url?.startsWith(chrome.runtime.getURL(""))) throw new Error("この画面からは書き出せません。");
        return exportBackup();
    }
  }
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) return false;
    handle2(message, sender).then(
      (value) => sendResponse({ ok: true, value }),
      (error) => sendResponse({
        ok: false,
        error: error instanceof Error ? error.message : "保存できませんでした。"
      })
    );
    return true;
  });
  chrome.runtime.onInstalled.addListener(async () => {
    await syncSites();
    await startOnOpenTabs();
  });
  chrome.runtime.onStartup.addListener(() => syncSites());
  chrome.permissions.onRemoved.addListener(() => syncSites());
  chrome.permissions.onAdded.addListener(async ({ origins }) => {
    await syncSites();
    await startOnOpenTabs(origins ?? []);
  });
})();
