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
  function currentEnvironment() {
    return {
      viewport: { width: innerWidth, height: innerHeight },
      browser: browserName(navigator.userAgent),
      os: osName(navigator.userAgent)
    };
  }

  // src/core/host.ts
  var HOST_TAG = "bugbark-root";
  function siblingsOf(element) {
    const children = [...element.parentElement?.children ?? [element]];
    return children.filter((child) => child.localName !== HOST_TAG);
  }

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
  function toCleanLink(page) {
    const query = page.query ? `?${page.query}` : "";
    const hash2 = page.hashPath ? `#${page.hashPath}` : "";
    return `${page.origin}${page.path}${query}${hash2}`;
  }
  function isSamePage(a, b, { environments }) {
    const isKnown = (page) => environments.some(({ origin }) => origin === page.origin);
    if (a.origin !== b.origin && !(isKnown(a) && isKnown(b))) return false;
    return toCleanLink({ ...a, origin: "" }) === toCleanLink({ ...b, origin: "" });
  }

  // src/messages.ts
  var START_PICKING = "startPicking";
  var TOGGLE_DISPLAY = "toggleDisplay";
  var BOARD_CHANGED = "boardChanged";

  // src/core/annotation.ts
  var KINDS = ["bug", "improve", "good"];
  var KIND_LABELS = {
    bug: "不具合",
    improve: "改善してほしい",
    good: "良い点"
  };
  var MAX_TEXT = 1e4;
  function findInputProblem(input) {
    if (!input.kind || !KINDS.includes(input.kind)) return "種類を選んでください。";
    if (!input.comment?.trim()) return "コメントを入力してください。";
    const longest = Math.max(...[input.comment, input.steps, input.expected].map((text) => text?.length ?? 0));
    return longest > MAX_TEXT ? `1つの欄に入れられるのは${MAX_TEXT}文字までです。` : null;
  }

  // src/core/position.ts
  var clamp = (value, min, max) => Math.min(Math.max(value, min), max);
  var round = (value) => Math.round(value * 1e4) / 1e4;
  function toRatio(box, point) {
    return {
      x: box.width > 0 ? round(clamp((point.x - box.left) / box.width, 0, 1)) : 0.5,
      y: box.height > 0 ? round(clamp((point.y - box.top) / box.height, 0, 1)) : 0.5
    };
  }
  function toPoint(box, ratio) {
    return { x: box.left + box.width * ratio.x, y: box.top + box.height * ratio.y };
  }
  function toArea(box, drawn) {
    return {
      x: round((drawn.left - box.left) / box.width),
      y: round((drawn.top - box.top) / box.height),
      width: round(drawn.width / box.width),
      height: round(drawn.height / box.height)
    };
  }
  function toBox(box, area) {
    const { x: left, y: top } = toPoint(box, area);
    return { left, top, width: box.width * area.width, height: box.height * area.height };
  }
  function centerOf({ left, top, width, height }) {
    return { x: left + width / 2, y: top + height / 2 };
  }
  var pointBox = ({ x, y }) => ({ left: x, top: y, width: 0, height: 0 });
  function similarity(a, b) {
    const width = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
    const height = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
    if (width <= 0 || height <= 0) return 0;
    const shared = width * height;
    return shared / (a.width * a.height + b.width * b.height - shared);
  }
  function clampToBox(box, point) {
    return {
      x: clamp(point.x, box.left, box.left + box.width),
      y: clamp(point.y, box.top, box.top + box.height)
    };
  }
  function fitImage(frame, natural, fit2, position) {
    if (!natural.width || !natural.height || !["contain", "cover", "none", "scale-down"].includes(fit2)) {
      return frame;
    }
    const contain = Math.min(frame.width / natural.width, frame.height / natural.height);
    const scale = {
      contain,
      cover: Math.max(frame.width / natural.width, frame.height / natural.height),
      none: 1,
      "scale-down": Math.min(1, contain)
    }[fit2];
    const width = natural.width * scale;
    const height = natural.height * scale;
    const [x = "50%", y = "50%"] = position.split(" ");
    return {
      left: frame.left + alignment(x, frame.width - width),
      top: frame.top + alignment(y, frame.height - height),
      width,
      height
    };
  }
  function alignment(value, space) {
    const amount = Number.parseFloat(value);
    if (Number.isNaN(amount)) return space / 2;
    return value.endsWith("%") ? space * amount / 100 : amount;
  }
  function referenceBox(element) {
    const rect = element.getBoundingClientRect();
    if (!(element instanceof HTMLImageElement)) return rect;
    const style = getComputedStyle(element);
    const px = (value) => Number.parseFloat(value) || 0;
    const left = px(style.borderLeftWidth) + px(style.paddingLeft);
    const right = px(style.borderRightWidth) + px(style.paddingRight);
    const top = px(style.borderTopWidth) + px(style.paddingTop);
    const bottom = px(style.borderBottomWidth) + px(style.paddingBottom);
    const scaleX = element.offsetWidth ? rect.width / element.offsetWidth : 1;
    const scaleY = element.offsetHeight ? rect.height / element.offsetHeight : 1;
    const inner = fitImage(
      {
        left,
        top,
        width: element.offsetWidth - left - right,
        height: element.offsetHeight - top - bottom
      },
      { width: element.naturalWidth, height: element.naturalHeight },
      style.objectFit,
      style.objectPosition
    );
    return {
      left: rect.left + inner.left * scaleX,
      top: rect.top + inner.top * scaleY,
      width: inner.width * scaleX,
      height: inner.height * scaleY
    };
  }

  // src/core/balloon.ts
  var MARGIN = 8;
  var GAP = 24;
  var CORNER = 10;
  function fit({ x, y }, size, screen) {
    const clamp2 = (value, length, limit) => Math.max(MARGIN, Math.min(value, limit - length - MARGIN));
    return { left: clamp2(x, size.width, screen.width), top: clamp2(y, size.height, screen.height), ...size };
  }
  function isApart(a, b, gap = 0) {
    return a.left + a.width + gap <= b.left || b.left + b.width + gap <= a.left || a.top + a.height + gap <= b.top || b.top + b.height + gap <= a.top;
  }
  function sidesOf(mark, size) {
    return {
      above: { x: mark.left, y: mark.top - GAP - size.height },
      below: { x: mark.left, y: mark.top + mark.height + GAP },
      right: { x: mark.left + mark.width + GAP, y: mark.top },
      left: { x: mark.left - GAP - size.width, y: mark.top }
    };
  }
  function choose(candidates, size, mark, screen) {
    return candidates.map((at) => fit(at, size, screen)).find((box) => isApart(box, mark, GAP / 2));
  }
  function placeBalloon(size, mark, moved, screen) {
    if (moved) {
      const { x, y } = centerOf(mark);
      return fit({ x: x + moved.x, y: y + moved.y }, size, screen);
    }
    const { above, below, right, left } = sidesOf(mark, size);
    const inside = { x: mark.left + GAP / 2, y: mark.top + GAP / 2 };
    return choose([above, below, right, left], size, mark, screen) ?? fit(inside, size, screen);
  }
  function placeDetail(size, balloon, mark, screen) {
    const { left, top } = balloon;
    const x = left + balloon.width - size.width;
    const y = top + balloon.height - size.height;
    const { above, below, right, left: side } = sidesOf(mark, size);
    const candidates = [{ x: left, y: top }, { x: left, y }, { x, y: top }, { x, y }, right, side, below, above];
    return choose(candidates, size, mark, screen) ?? fit({ x: left, y: top }, size, screen);
  }
  function placeForm(size, mark, screen) {
    const { above, below, right, left } = sidesOf(mark, size);
    return choose([right, left, below, above], size, mark, screen) ?? fit(right, size, screen);
  }
  function connect(a, b) {
    if (!isApart(a, b)) return null;
    const start2 = nearest(a, nearest(b, centerOf(a)));
    return [start2, nearest(b, start2)];
  }
  function nearest({ left, top, width, height }, point) {
    const radius = Math.min(CORNER, width / 4, height / 4);
    const clamp2 = (value, min, max) => Math.min(Math.max(value, min), max);
    const core = {
      x: clamp2(point.x, left + radius, left + width - radius),
      y: clamp2(point.y, top + radius, top + height - radius)
    };
    const distance = Math.hypot(point.x - core.x, point.y - core.y);
    if (distance <= radius) return point;
    const ratio = radius / distance;
    return { x: core.x + (point.x - core.x) * ratio, y: core.y + (point.y - core.y) * ratio };
  }

  // src/core/selectors.ts
  var TEST_ATTRIBUTES = ["data-testid", "data-test-id", "data-test", "data-cy", "data-qa"];
  var SAFE_VALUE = /^[\w\-:./]{1,100}$/;
  var GENERATED_ID = /\d{3,}|^(radix|headlessui|react-aria|mui|ember|ext-gen|yui|uid)|[0-9a-f]{8,}|[:.]/i;
  function isPathSelector(selector) {
    return selector.includes(" > ");
  }
  function directSelectors(element) {
    const root = element.ownerDocument;
    const candidates = [];
    for (const name of TEST_ATTRIBUTES) {
      const value = element.getAttribute(name);
      if (value && SAFE_VALUE.test(value)) candidates.push(`[${name}="${value}"]`);
    }
    const id = element.id;
    if (/^[A-Za-z][\w-]*$/.test(id) && !GENERATED_ID.test(id)) candidates.push(`#${id}`);
    return candidates.filter((selector) => root.querySelectorAll(selector).length === 1);
  }
  function findAnchor(element) {
    for (let node = element.parentElement; node && node !== node.ownerDocument.body; node = node.parentElement) {
      const selector = directSelectors(node)[0];
      if (selector) return { element: node, selector };
    }
    return null;
  }
  function step(element) {
    const siblings = siblingsOf(element);
    if (!/^[a-z][a-z0-9-]*$/.test(element.localName)) {
      return `*:nth-child(${siblings.indexOf(element) + 1})`;
    }
    const sameTag = siblings.filter((sibling) => sibling.localName === element.localName);
    return `${element.localName}:nth-of-type(${sameTag.indexOf(element) + 1})`;
  }
  function pathFrom(ancestor, start2, element) {
    const steps = [];
    for (let node = element; node && node !== ancestor; node = node.parentElement) {
      steps.unshift(step(node));
    }
    return [start2, ...steps].join(" > ");
  }
  function buildSelectors(element) {
    const { body } = element.ownerDocument;
    if (element === body || !body.contains(element)) return ["body"];
    const selectors = directSelectors(element);
    const anchor = findAnchor(element);
    if (anchor) selectors.push(pathFrom(anchor.element, anchor.selector, element));
    selectors.push(pathFrom(body, "body", element));
    return selectors;
  }

  // src/core/fingerprint.ts
  var EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="searchbox"]';
  var IGNORED = `${EDITABLE}, script, style, noscript, template, ${HOST_TAG}`;
  var LONG_TEXT = 300;
  var HEAD_LENGTH = 100;
  function readText(element) {
    if (element.closest(IGNORED)) return null;
    const parts = [];
    const collect = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) parts.push(child.nodeValue ?? "");
        else if (child instanceof Element && !child.matches(IGNORED)) {
          parts.push(" ");
          collect(child);
          parts.push(" ");
        }
      }
    };
    collect(element);
    return parts.join("").replace(/\s+/g, " ").trim() || null;
  }
  function readLabel(element) {
    if (!element) return null;
    const text = readText(element);
    if (!text || text.length <= LONG_TEXT) return text;
    const heading = element.querySelector("h1, h2, h3, h4, h5, h6, legend, caption");
    return heading && readText(heading) || text.slice(0, HEAD_LENGTH);
  }
  function isListItem(element) {
    return element.matches('tr, li, [role="row"], [role="listitem"]');
  }
  function readLevel(element, depth) {
    const siblings = siblingsOf(element);
    const index = siblings.indexOf(element);
    return {
      depth,
      index,
      count: siblings.length,
      self: readLabel(element),
      prev: readLabel(siblings[index - 1] ?? null),
      next: readLabel(siblings[index + 1] ?? null)
    };
  }
  function readLevels(element) {
    const { body } = element.ownerDocument;
    const levels = [];
    let hasNeighbors = false;
    let depth = 0;
    for (let node = element; node && node !== body; node = node.parentElement, depth++) {
      const siblings = siblingsOf(node).filter((other) => other !== node);
      const hasTwin = siblings.some((other) => other.localName === node.localName);
      if (depth > 0 && hasNeighbors && !hasTwin && !isListItem(node)) continue;
      const level = readLevel(node, depth);
      if (siblings.some((other) => readLabel(other) === level.self)) level.self = null;
      levels.push(level);
      hasNeighbors ||= siblings.length > 0;
    }
    return levels;
  }
  function readImageSource(image) {
    const source = image.getAttribute("src");
    if (!source) return null;
    if (source.startsWith("data:")) return source;
    try {
      const url = new URL(source, image.baseURI);
      return url.protocol === "blob:" ? null : url.pathname;
    } catch {
      return null;
    }
  }
  async function describeTarget(element, place, size, measured, hash2) {
    const selectors = buildSelectors(element);
    const text = readText(element);
    const levels = readLevels(element);
    const image = element instanceof HTMLImageElement ? element : null;
    const source = image && readImageSource(image);
    const naturalSize = image && { width: image.naturalWidth, height: image.naturalHeight };
    const hashed = await hashAll([text, source, ...levels.flatMap((l) => [l.self, l.prev, l.next])], hash2);
    const [textHash = null, srcHash = null, ...levelHashes] = hashed;
    return {
      selectors,
      tag: element.localName,
      textHash,
      size,
      offset: place.offset,
      area: place.area,
      text: place.text,
      image: naturalSize && { srcHash, naturalSize },
      measured,
      siblings: levels.map(
        ({ depth, index, count }, i) => ({
          depth,
          index,
          count,
          selfHash: levelHashes[i * 3] ?? null,
          prevHash: levelHashes[i * 3 + 1] ?? null,
          nextHash: levelHashes[i * 3 + 2] ?? null
        })
      )
    };
  }
  async function hashAll(texts, hash2) {
    const present = texts.filter((text) => text !== null);
    const hashes = present.length > 0 ? await hash2(present) : [];
    let next = 0;
    return texts.map((text) => text === null ? null : hashes[next++] ?? null);
  }

  // src/core/changes.ts
  var CHANGE_LABELS = {
    text: "文字",
    size: "大きさ",
    image: "画像"
  };
  async function detectChanges(element, target, now, hash2) {
    const image = element instanceof HTMLImageElement ? element : null;
    const [text, source] = await hashAll([readText(element), image && readImageSource(image)], hash2);
    const changes = [];
    if (text !== target.textHash) changes.push("text");
    if (image && target.image && isImageReplaced(image, source ?? null, target.image)) changes.push("image");
    if (image?.complete !== false && isResized(target, now)) changes.push("size");
    return changes;
  }
  function isImageReplaced(image, srcHash, recorded) {
    if (srcHash !== recorded.srcHash) return true;
    if (image.srcset || image.parentElement?.localName === "picture") return false;
    const { width, height } = recorded.naturalSize;
    if (!width || !image.naturalWidth) return false;
    return image.naturalWidth !== width || image.naturalHeight !== height;
  }
  function isResized({ size, measured }, now) {
    const sameScreen = measured.os !== null && measured.os === now.os && Math.abs(measured.viewportWidth - now.viewportWidth) <= measured.viewportWidth * 0.02;
    if (!sameScreen) return false;
    const differs = (before, after) => Math.abs(before - after) > Math.max(4, before * 0.1);
    return differs(size.width, now.size.width) || differs(size.height, now.size.height);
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

  // src/core/resolve.ts
  async function resolveTarget(target, root, hash2) {
    const direct = target.selectors.filter((selector) => !isPathSelector(selector));
    const paths = target.selectors.filter(isPathSelector);
    let unsure = false;
    for (const selector of direct) {
      const matches = queryAll(root, selector);
      const only = matches.length === 1 ? matches[0] : void 0;
      if (only?.localName === target.tag) return { status: "found", element: only };
      if (matches.length > 0) unsure = true;
    }
    for (const selector of paths) {
      const element = queryAll(root, selector)[0];
      if (!element || element.localName !== target.tag) continue;
      const limit = selector.startsWith("body > ") ? root.body : findAnchor(element)?.element ?? root.body;
      const trusted = direct.length === 0 || await hasSameContent(element, target, hash2);
      if (trusted && await hasSameNeighbors(element, limit, target, hash2)) {
        return { status: "found", element };
      }
      unsure = true;
    }
    return { status: unsure ? "ambiguous" : "notFound" };
  }
  function queryAll(root, selector) {
    try {
      return [...root.querySelectorAll(selector)];
    } catch {
      return [];
    }
  }
  async function hasSameContent(element, target, hash2) {
    const source = element instanceof HTMLImageElement ? readImageSource(element) : null;
    const [text, image] = await hashAll([readText(element), source], hash2);
    if (target.textHash !== null) return text === target.textHash;
    const srcHash = target.image?.srcHash ?? null;
    return srcHash !== null && image === srcHash;
  }
  async function hasSameNeighbors(element, limit, target, hash2) {
    for (const recorded of target.siblings) {
      const node = ancestorAt(element, recorded.depth, limit);
      if (!node) break;
      const level = readLevel(node, recorded.depth);
      const [self, prev, next] = await hashAll([level.self, level.prev, level.next], hash2);
      if (recorded.selfHash !== null && recorded.selfHash === self) continue;
      const sameNeighbors = recorded.count === level.count && recorded.prevHash === prev && recorded.nextHash === next;
      const hasEvidence = recorded.count > 1 || !isListItem(node);
      if (!sameNeighbors || !hasEvidence) return false;
    }
    return true;
  }
  function ancestorAt(element, depth, limit) {
    let node = element;
    for (let i = 0; i < depth && node && node !== limit; i++) node = node.parentElement;
    return node === limit ? null : node;
  }

  // src/core/text.ts
  var MAX_MARGIN = { left: 4, top: 1.5, right: 4, bottom: 1.5 };
  function textNodes(element) {
    if (element.closest(IGNORED)) return [];
    const walker = element.ownerDocument.createTreeWalker(
      element,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
      (node) => {
        if (node.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
        return node.matches(IGNORED) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
      }
    );
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    return nodes;
  }
  var countOf = (text) => text.replace(/\s/g, "").length;
  function recordText(element, drawn) {
    if (isWhole(element, drawn)) return null;
    const range = element.ownerDocument.createRange();
    let length = 0;
    let start2 = -1;
    let end = -1;
    let isInside = false;
    for (const node of textNodes(element)) {
      range.selectNodeContents(node);
      if (![...range.getClientRects()].some((line) => touches(line, drawn))) {
        length += countOf(node.data);
        isInside = false;
        continue;
      }
      for (let i = 0, size = 1; i < node.data.length; i += size) {
        size = node.data.codePointAt(i) > 65535 ? 2 : 1;
        if (/\s/.test(node.data[i])) continue;
        range.setStart(node, i);
        range.setEnd(node, i + size);
        const box2 = [...range.getClientRects()].find(({ width }) => width > 0);
        if (box2) isInside = holds(drawn, box2);
        if (isInside) {
          if (start2 >= 0 && end !== length) return null;
          if (start2 < 0) start2 = length;
          end = length + size;
        }
        length += size;
      }
    }
    if (start2 < 0) return null;
    const lines = joinLines(findRanges(element, { start: start2, end, length }).flatMap((found) => [...found.getClientRects()]));
    const [box, other] = groupLines(lines);
    if (!box || other) return null;
    const unit = lines[0].height;
    const margin = {
      left: round((box.left - drawn.left) / unit),
      top: round((box.top - drawn.top) / unit),
      right: round((drawn.left + drawn.width - box.left - box.width) / unit),
      bottom: round((drawn.top + drawn.height - box.top - box.height) / unit)
    };
    const isFar = Object.keys(margin).some((side) => margin[side] > MAX_MARGIN[side]);
    return isFar ? null : { start: start2, end, length, margin };
  }
  function findRanges(element, { start: start2, end, length }) {
    const nodes = textNodes(element).map((node) => ({ node, count: countOf(node.data) }));
    const total = nodes.reduce((sum, { count }) => sum + count, 0);
    const added = total - length;
    const last = end + added;
    if (last <= start2 || added > Math.max(end - start2, 10)) return [];
    const ranges = [];
    let position = 0;
    for (const { node, count } of nodes) {
      const from = Math.max(start2 - position, 0);
      const to = Math.min(last - position, count);
      position += count;
      if (from >= to) continue;
      const range = element.ownerDocument.createRange();
      range.setStart(node, indexOf(node.data, from));
      range.setEnd(node, indexOf(node.data, to - 1) + 1);
      ranges.push(range);
    }
    return ranges;
  }
  function indexOf(text, count) {
    let left = count;
    for (let i = 0; i < text.length; i++) {
      if (!/\s/.test(text[i]) && left-- === 0) return i;
    }
    return text.length;
  }
  function placeText(ranges, { left, top, right, bottom }) {
    const lines = joinLines(ranges.flatMap((range) => [...range.getClientRects()]));
    const unit = lines[0]?.height ?? 0;
    return groupLines(lines).map((box) => ({
      left: box.left - left * unit,
      top: box.top - top * unit,
      width: box.width + (left + right) * unit,
      height: box.height + (top + bottom) * unit
    }));
  }
  function joinLines(parts) {
    const lines = [];
    for (const part of parts) {
      if (!part.width || !part.height) continue;
      const line = lines.at(-1);
      const shared = line ? overlap(line.top, line.height, part.top, part.height) : 0;
      if (line && shared >= Math.min(line.height, part.height) / 2) lines[lines.length - 1] = union(line, part);
      else lines.push(part);
    }
    return lines;
  }
  function groupLines(lines) {
    const [first, second] = lines;
    if (!first) return [];
    if (second && lines.length === 2 && overlap(first.left, first.width, second.left, second.width) <= 0) return lines;
    return [lines.reduce(union)];
  }
  function union(a, b) {
    const left = Math.min(a.left, b.left);
    const top = Math.min(a.top, b.top);
    return {
      left,
      top,
      width: Math.max(a.left + a.width, b.left + b.width) - left,
      height: Math.max(a.top + a.height, b.top + b.height) - top
    };
  }
  var overlap = (a, aLength, b, bLength) => Math.min(a + aLength, b + bLength) - Math.max(a, b);
  var touches = (a, b) => overlap(a.left, a.width, b.left, b.width) >= 0 && overlap(a.top, a.height, b.top, b.height) >= 0;
  function holds(drawn, character) {
    if (drawn.width === 0) return touches(drawn, character);
    const center = character.left + character.width / 2;
    const shared = overlap(drawn.top, drawn.height, character.top, character.height);
    return center >= drawn.left && center <= drawn.left + drawn.width && shared >= Math.min(drawn.height, character.height) / 2;
  }
  function isWhole(element, drawn) {
    if (getComputedStyle(element).display === "inline") return false;
    const { left, top, width, height } = element.getBoundingClientRect();
    const sharedWidth = overlap(left, width, drawn.left, drawn.width);
    const sharedHeight = overlap(top, height, drawn.top, drawn.height);
    return sharedWidth > 0 && sharedHeight > 0 && sharedWidth * sharedHeight >= width * height * 0.9;
  }

  // src/core/overlap.ts
  var MIN_SIZE = 12;
  var MIN_SHARE = 1 / 3;
  function groupOverlapping(places) {
    const groups = [];
    places.forEach((boxes, i) => {
      const isTouching = (group) => group.some((j) => boxes.some((box) => places[j].some((other) => isOverlapping(box, other))));
      const touching = groups.filter(isTouching);
      const [first, ...others] = touching;
      if (!first) {
        groups.push([i]);
        return;
      }
      first.push(...others.flat(), i);
      first.sort((a, b) => a - b);
      for (const other of others) groups.splice(groups.indexOf(other), 1);
    });
    return groups;
  }
  function isOverlapping(a, b) {
    const [first, second] = [enlarge(a), enlarge(b)];
    const width = Math.min(first.right, second.right) - Math.max(first.left, second.left);
    const height = Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top);
    if (width <= 0 || height <= 0) return false;
    return width * height >= Math.min(sizeOf(first), sizeOf(second)) * MIN_SHARE;
  }
  function enlarge({ left, top, width, height }) {
    const x = Math.max(MIN_SIZE - width, 0) / 2;
    const y = Math.max(MIN_SIZE - height, 0) / 2;
    return { left: left - x, top: top - y, right: left + width + x, bottom: top + height + y };
  }
  var sizeOf = ({ left, top, right, bottom }) => (right - left) * (bottom - top);

  // src/core/width.ts
  function describeWidthGap(recorded, current) {
    if (Math.abs(recorded - current) <= Math.max(recorded, current) * 0.25) return null;
    const name = recorded < 600 ? "スマホ幅" : recorded < 1024 ? "タブレット幅" : "PC幅";
    return `${name}（${recorded}px）での指摘`;
  }

  // src/ui/dom.ts
  function h(tag, props = {}, ...children) {
    const element = Object.assign(document.createElement(tag), props);
    element.append(...children.filter((child) => child !== null && child !== false));
    return element;
  }

  // src/ui/close.ts
  function closeButton(run) {
    const button = h("button", { type: "button", className: "close", title: "閉じる", ariaLabel: "閉じる" }, "×");
    button.addEventListener("click", run);
    return button;
  }

  // src/ui/confirm.ts
  function confirmButton(label, run, problem) {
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
        await run();
      } catch (error) {
        problem.textContent = error instanceof Error ? error.message : "うまくいきませんでした。";
        problem.hidden = false;
        button.disabled = false;
      }
    });
    return button;
  }

  // src/content/actions.ts
  function describeSource({ stage, author }) {
    if (stage === "draft") return "下書き";
    return stage === "waiting" ? `${author.name}（送信待ち）` : author.name;
  }

  // src/content/api.ts
  var CACHE_LIMIT = 1e3;
  var cache = /* @__PURE__ */ new Map();
  var hash = async (texts) => {
    const unknown = [...new Set(texts)].filter((text) => !cache.has(text));
    const found = /* @__PURE__ */ new Map();
    if (unknown.length > 0) {
      const hashes = await send("hash", { texts: unknown });
      unknown.forEach((text, i) => found.set(text, hashes[i]));
    }
    const result = texts.map((text) => found.get(text) ?? cache.get(text));
    if (cache.size + found.size > CACHE_LIMIT) cache.clear();
    for (const [text, value] of found) cache.set(text, value);
    return result;
  };

  // src/content/drag.ts
  var DRAG_START = 5;
  function isControl(handle, { target, clientX }) {
    if (target !== handle) return target instanceof Element && target.closest("button") !== handle.closest("button");
    const contentRight = handle.getBoundingClientRect().left + handle.clientLeft + handle.clientWidth;
    return handle.scrollHeight > handle.clientHeight && clientX >= contentRight;
  }
  function makeDraggable(handle, { onStart, onMove, onDrop }) {
    let from = null;
    let moved = false;
    let pointerId = 0;
    handle.addEventListener("pointerdown", (event) => {
      moved = false;
      if (event.button !== 0 || isControl(handle, event)) return;
      from = { x: event.clientX, y: event.clientY };
      pointerId = event.pointerId;
      handle.setPointerCapture(pointerId);
    });
    handle.addEventListener("mousedown", (event) => {
      if (!from) return;
      if (event.detail <= 1 || handle instanceof HTMLButtonElement) return event.preventDefault();
      from = null;
      handle.releasePointerCapture(pointerId);
    });
    handle.addEventListener("pointermove", (event) => {
      if (!from) return;
      const by = { x: event.clientX - from.x, y: event.clientY - from.y };
      if (!moved) {
        if (Math.hypot(by.x, by.y) < DRAG_START) return;
        moved = true;
        onStart();
      }
      onMove(by);
    });
    handle.addEventListener("lostpointercapture", () => {
      from = null;
      if (moved) onDrop();
    });
    handle.addEventListener(
      "click",
      (event) => {
        if (moved && event.detail > 0) event.stopImmediatePropagation();
        moved = false;
      },
      { capture: true }
    );
  }

  // src/content/placement.ts
  function boxesOf({ element, place: { offset, area, text }, ranges }) {
    const [first, second] = text ? placeText(ranges, text.margin) : [];
    if (first && !area) return [pointBox(centerOf(first))];
    if (first) return second && second.width > first.width ? [second, first] : [first, second];
    const reference = referenceBox(element);
    if (area) return [toBox(reference, area)];
    return [pointBox(clampToBox(element.getBoundingClientRect(), toPoint(reference, offset)))];
  }
  var HIDDEN = { status: "hidden" };
  var OFFSCREEN = { status: "offscreen" };
  var AXES = [
    { start: "left", length: "width", overflow: "overflowX" },
    { start: "top", length: "height", overflow: "overflowY" }
  ];
  function placeTarget(target) {
    const { element } = target;
    if (!isRendered(element)) return HIDDEN;
    const rect = element.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0 || isOutsidePage(rect)) return HIDDEN;
    const [mark, rest] = boxesOf(target);
    const placement = clip(element, rect, mark);
    if (placement.status !== "visible" || !rest) return placement;
    const other = clip(element, rect, rest);
    return { ...placement, rest: other.status === "visible" ? other.shown : null };
  }
  function clip(element, rect, mark) {
    const core = intersect(mark, rect);
    const shown = { ...mark };
    const screen = { left: 0, top: 0, width: innerWidth, height: innerHeight };
    let clipped = AXES.some((axis) => isOutside(core, screen, axis));
    let { position } = getComputedStyle(element);
    for (let node = element.parentElement; node && node !== document.body && position !== "fixed"; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (position === "absolute" && style.position === "static") continue;
      position = style.position;
      const box = node.getBoundingClientRect();
      for (const axis of AXES) {
        const overflow = style[axis.overflow];
        if (overflow === "visible") continue;
        if (!isOutside(core, box, axis)) cut(shown, core, box, axis);
        else if (overflow === "hidden" || overflow === "clip") return HIDDEN;
        else clipped = true;
      }
    }
    return clipped ? OFFSCREEN : { status: "visible", mark, shown, rest: null };
  }
  function intersect(a, b) {
    const left = Math.max(a.left, b.left);
    const top = Math.max(a.top, b.top);
    const width = Math.min(a.left + a.width, b.left + b.width) - left;
    const height = Math.min(a.top + a.height, b.top + b.height) - top;
    return width > 0 && height > 0 ? { left, top, width, height } : pointBox(clampToBox(b, centerOf(a)));
  }
  function isOutside(core, box, { start: start2, length }) {
    const [from, to] = [box[start2], box[start2] + box[length]];
    const [first, last] = [core[start2], core[start2] + core[length]];
    return first === last ? first < from || first > to : last <= from || first >= to;
  }
  function cut(shown, core, box, { start: start2, length }) {
    const [from, to] = [box[start2], box[start2] + box[length]];
    let [first, last] = [shown[start2], shown[start2] + shown[length]];
    if (core[start2] < from) first = Math.max(first, from);
    if (core[start2] + core[length] > to) last = Math.min(last, to);
    shown[start2] = first;
    shown[length] = last - first;
  }
  function isRendered(element) {
    if (!element.isConnected || !element.checkVisibility({ visibilityProperty: true })) return false;
    return element.parentElement?.checkVisibility({ opacityProperty: true }) ?? true;
  }
  function isOutsidePage(rect) {
    const { scrollWidth, scrollHeight } = document.documentElement;
    return rect.right + scrollX <= 0 || rect.bottom + scrollY <= 0 || rect.left + scrollX >= Math.max(scrollWidth, innerWidth) || rect.top + scrollY >= Math.max(scrollHeight, innerHeight);
  }

  // src/content/styles.ts
  var STYLES = `
:host {
  all: initial !important;
  position: fixed !important;
  inset: 0 !important;
  z-index: 2147483647 !important;
  pointer-events: none !important;
  display: block !important;
}
:host::backdrop { display: none !important; }
* { box-sizing: border-box; }
[hidden] { display: none !important; }

.curtain, .dot, .balloon, .card, .corner { pointer-events: auto; }
.curtain, .guide, .selected, .area, .card, .bubble, .balloon, .lines, .corner {
  position: fixed;
  font: 13px/1.5 system-ui, "Hiragino Sans", "Yu Gothic UI", Meiryo, sans-serif;
  color: #1f2328;
}
.selected, .area, .bubble, .balloon, .card, .lines line { --color: ${COLORS[0]}; }
.curtain { inset: 0; cursor: crosshair; touch-action: none; }
.guide {
  top: 16px; left: 50%; transform: translateX(-50%);
  padding: 8px 16px; border-radius: 999px;
  background: #1f2328; color: #fff; white-space: nowrap;
}

.area[data-number]::before {
  content: attr(data-number);
  position: absolute; left: -2px; bottom: 100%; min-width: 18px; padding: 0 4px;
  border-radius: 3px 3px 0 0; background: var(--color); color: #fff;
  font-size: 11px; line-height: 18px; text-align: center;
}

.area.at-top[data-number]::before { bottom: auto; top: -2px; border-radius: 3px 0 3px 0; }

button, textarea { font: inherit; color: inherit; }
button { cursor: pointer; }
button:focus-visible, textarea:focus-visible, .visibility input:focus-visible, .kinds input:focus-visible + span {
  outline: 2px solid #b45309; outline-offset: 1px;
}

/* 囲んだ範囲。下のページはそのまま操作できる */
.area {
  /* 数文字だけの小さい囲みも、四角形に見えるようにする */
  border: 2px dashed var(--color); border-radius: min(${CORNER}px, 25%); background: color-mix(in srgb, var(--color) 6%, transparent);
  box-shadow: 0 0 0 1px rgb(255 255 255 / .6);
}
.area.pointed { border-style: solid; background: color-mix(in srgb, var(--color) 22%, transparent); }
.balloon.pointed, .pointed .dot { outline: 3px solid color-mix(in srgb, var(--color) 45%, transparent); }
.dot, .point::after {
  position: absolute; left: -6px; top: -6px; width: 12px; height: 12px; padding: 0;
  border: 2px solid #fff; border-radius: 50%; background: var(--color);
  box-shadow: 0 0 0 1px rgb(0 0 0 / .3);
}
.point::after { content: ""; }
.numbered .dot, .point[data-number]::after {
  left: -10px; top: -10px; width: 20px; height: 20px;
  color: #fff; font-size: 11px; font-weight: 600; line-height: 16px; text-align: center;
}
.point[data-number]::after { content: attr(data-number); }
.lines { inset: 0; width: 100%; height: 100%; }
.lines line { stroke: var(--color); stroke-width: 2; }
.lines .link { stroke-dasharray: 6 4; }
.balloon {
  display: grid; width: max-content; max-width: 230px;
  border: 1.5px solid var(--color); border-radius: ${CORNER}px;
  background: color-mix(in srgb, var(--color) 7%, #fff);
  box-shadow: 0 2px 8px rgb(0 0 0 / .18);
}
.open {
  display: grid; grid-template-columns: minmax(0, 1fr); padding: 5px 10px; border: 0; border-radius: inherit;
  background: none; text-align: left; cursor: grab; touch-action: none; user-select: none;
}
/* 「共有する」のまわりも、つかんだり開いたりできるように、ボタンの上に重ねる */
.balloon:has(.share) .open { min-width: 96px; padding-bottom: 36px; }
.balloon .share { position: absolute; right: 8px; bottom: 7px; padding: 2px 12px; border-radius: 999px; font-size: 12px; }
.share, .actions .share { border: 1px solid var(--color); background: var(--color); color: #fff; }
.share:disabled { opacity: .5; cursor: default; }
.balloon.draft { border-style: dashed; }
.balloon.opened { visibility: hidden; }
.detail { cursor: grab; }
.open:active, .detail:active { cursor: grabbing; }
.handle { margin: -14px -14px 0; padding: 14px 14px 4px; touch-action: none; user-select: none; }
.meta { font-size: 11px; color: var(--color); }
.tags { display: flex; flex-wrap: wrap; gap: 4px; }
.tags:empty { display: none; }
.tag {
  padding: 0 6px; border-radius: 4px; background: #1f2328; color: #fff;
  font-size: 11px; white-space: nowrap;
}
.excerpt {
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;
  overflow: hidden; white-space: pre-wrap; overflow-wrap: anywhere;
}
.more { color: var(--color); font-size: 12px; text-decoration: underline; }

.card {
  width: 300px; max-height: calc(100vh - 24px); overflow: auto; padding: 14px;
  border: 1px solid #d0d7de; border-radius: 12px; background: #fff;
  box-shadow: 0 8px 28px rgb(0 0 0 / .22);
}
.close {
  position: sticky; top: -10px; float: right; width: 28px; height: 28px; margin: -10px -10px 0 8px; padding: 0;
  border: 0; border-radius: 6px; background: #fff; color: #59636e; font-size: 20px; line-height: 28px;
}
.hide {
  float: right; height: 28px; margin: -10px -6px 0 4px; padding: 0 6px;
  border: 0; border-radius: 6px; background: none; color: #59636e; font-size: 12px;
}
.close:hover, .hide:hover { background: #eaeef2; color: #1f2328; }
.form { display: grid; gap: 10px; width: fit-content; min-width: 300px; max-width: calc(100vw - 16px); }
.form label { display: grid; gap: 3px; }
.form, .form label, .bug-fields { grid-template-columns: minmax(0, 1fr); }
.target-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.targets { display: flex; gap: 6px; flex-wrap: wrap; }
.target {
  display: inline-flex; align-items: center; gap: 2px; padding: 1px 8px;
  border-radius: 999px; background: #b45309; color: #fff; font-size: 12px;
}
.target button { padding: 0 2px; border: 0; background: none; }
.target .replace { margin-left: 4px; font-size: 11px; text-decoration: underline; }
.add { margin-left: auto; padding: 3px 9px; border: 1px dashed #b45309; border-radius: 6px; background: #fff; color: #92400e; font-size: 12px; }
fieldset { margin: 0; padding: 0; border: 0; min-width: 0; }
legend { padding: 0 0 3px; }
.kinds { display: flex; gap: 6px; }
.kinds label { position: relative; display: block; }
.kinds input { position: absolute; inset: 0; margin: 0; opacity: 0; cursor: pointer; }
.kinds span {
  display: block; padding: 4px 9px; border: 1px solid #d0d7de; border-radius: 999px;
  font-size: 12px; white-space: nowrap;
}
.kinds input:checked + span { border-color: #1f2328; background: #1f2328; color: #fff; }
textarea {
  /* 1つを横に広げると、入力欄全体が広がり、ほかの欄もそろう */
  width: 270px; min-width: 100%; max-width: 100%; min-height: 34px;
  padding: 6px 8px; border: 1px solid #8c959f; border-radius: 6px;
  background: #fff; resize: both;
}
.bug-fields { display: grid; gap: 10px; }
.problem { margin: 0; color: #b91c1c; }
.actions { display: flex; justify-content: flex-end; gap: 8px; }
.actions button { padding: 5px 12px; border: 1px solid #d0d7de; border-radius: 6px; background: #f6f8fa; }
.actions .primary { border-color: #92400e; background: #92400e; color: #fff; }
.actions .danger { color: #b91c1c; margin-right: auto; }
.actions button:disabled { opacity: .5; cursor: default; }

/* 画面の隅に置く、一覧を開くボタン */
.corner {
  bottom: 16px; padding: 6px 14px; border: 1.5px solid #d0d7de; border-radius: 999px; background: #fff;
  box-shadow: 0 2px 8px rgb(0 0 0 / .18);
}
.missing-toggle { right: 16px; border: 1.5px dashed #b45309; background: #fffbeb; }
.visibility-toggle { left: 16px; }
.visibility { --color: #1f2328; left: 16px; bottom: 60px; width: 260px; max-height: min(480px, calc(100vh - 80px)); }
.visibility h2 { margin: 12px 0 2px; color: #59636e; font-size: 11px; font-weight: 600; }
.visibility ul { margin: 0; padding: 0; list-style: none; }
.visibility ul ul { padding-left: 26px; }
.visibility label { display: flex; align-items: flex-start; gap: 8px; padding: 4px; border-radius: 6px; cursor: pointer; }
.visibility label:hover { background: #f0f3f6; }
.visibility label > span { min-width: 0; overflow-wrap: anywhere; }
.visibility .line { display: block; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.visibility input {
  appearance: none; display: grid; place-items: center; flex: none; width: 18px; height: 18px; margin: 1px 0 0;
  border: 2px solid var(--color); border-radius: 4px; background: #fff; cursor: pointer;
}
.visibility input:is(:checked, :indeterminate) { background: var(--color); }
.visibility input::before { color: #fff; font-size: 13px; font-weight: 700; line-height: 1; }
.visibility input:checked::before { content: "✓"; }
.visibility input:indeterminate::before { content: "–"; }
.missing { right: 16px; bottom: 60px; width: 320px; max-height: min(420px, calc(100vh - 80px)); }
.missing ul { margin: 0; padding: 0; list-style: none; }
.missing li { margin-top: 10px; padding-top: 10px; border-top: 1px solid #d0d7de; }
.missing p { margin: 2px 0 6px; white-space: pre-wrap; overflow-wrap: anywhere; }
.missing .reason { color: #59636e; font-size: 12px; }

.detail p { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.detail .comment { margin: 2px 0 10px; font-size: 14px; }
.detail .field { margin-bottom: 10px; }
.detail strong { font-size: 11px; color: #59636e; }
`;

  // src/content/layer.ts
  var PRIVATE_EVENTS = [
    ...["keydown", "keyup", "keypress", "input", "paste", "copy", "cut"],
    ...["pointerdown", "pointerup", "mousedown", "mouseup", "click", "contextmenu", "touchstart", "focusin"]
  ];
  var Layer = class {
    host = document.createElement(HOST_TAG);
    root = this.host.attachShadow({ mode: "closed" });
    styles = createSheet(STYLES);
    /** 表示をまとめて消している間だけ重ねる */
    hiding = createSheet(":host { display: none !important; }");
    selected = [];
    notice = null;
    /** 開いている順に並べた、ページを覆うポップアップ */
    dialogs = [];
    constructor() {
      this.root.adoptedStyleSheets = [this.styles];
      for (const type of PRIVATE_EVENTS) {
        this.root.addEventListener(type, (event) => event.stopPropagation());
      }
      for (const old of document.querySelectorAll(HOST_TAG)) old.remove();
      this.host.popover = "manual";
      this.attach();
    }
    /**
     * 層をあるべき場所に置く。ページの作り直しで消されたときは戻す。
     * ページを覆う <dialog> が開いている間は、その外側を操作できないので、中に移す。
     */
    attach() {
      const open = [...document.querySelectorAll("dialog:modal")];
      this.dialogs = [
        ...this.dialogs.filter((dialog) => open.includes(dialog)),
        ...open.filter((dialog) => !this.dialogs.includes(dialog))
      ];
      const parent = this.dialogs.at(-1) ?? document.documentElement;
      if (this.host.parentElement !== parent) {
        this.keepFocus(() => {
          parent.append(this.host);
          this.host.showPopover();
        });
      } else if (!this.host.matches(":popover-open")) this.host.showPopover();
    }
    /** ページのポップアップが開いたあとに、その上へ出し直す */
    raise() {
      this.attach();
      this.keepFocus(() => {
        this.host.hidePopover();
        this.host.showPopover();
      });
    }
    get isHidden() {
      return this.root.adoptedStyleSheets.includes(this.hiding);
    }
    /** 書きかけや開いている一覧はそのままにして、見た目だけをまとめて消す */
    setHidden(hidden) {
      this.root.adoptedStyleSheets = hidden ? [this.styles, this.hiding] : [this.styles];
    }
    /** 画面の上に、短い知らせを出す */
    notify(text) {
      this.clearNotice();
      const notice = h("div", { className: "guide", role: "status" }, text);
      this.notice = notice;
      this.root.append(notice);
      setTimeout(() => notice.remove(), 5e3);
    }
    clearNotice() {
      this.notice?.remove();
    }
    keepFocus(change) {
      const active = this.root.activeElement;
      change();
      if (active instanceof HTMLElement) active.focus();
    }
    /** 選んだ場所を、囲んだとおりの枠か、点で示す。2つ以上なら番号を付ける。見つからないものは番号だけ飛ばす */
    outline(marks) {
      for (const frame of this.selected) frame.node.remove();
      this.selected = marks.map((mark, i) => {
        const frame = createFrame(mark);
        if (marks.length > 1) frame.node.dataset.number = String(i + 1);
        return frame;
      });
      this.root.prepend(...this.selected.map((frame) => frame.node));
      this.updateOutline();
    }
    updateOutline() {
      for (const frame of this.selected) updateFrame(frame);
    }
  };
  function createSheet(css) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    return sheet;
  }
  function createFrame(mark) {
    return { node: h("div", { className: mark?.place.area ? "selected area" : "selected point", hidden: true }), mark };
  }
  function updateFrame({ node, mark }) {
    const size = mark && sizeOf2(mark.element);
    node.hidden = !size?.width || !size.height;
    if (!mark || node.hidden) return;
    const [box] = boxesOf(mark);
    node.classList.toggle("at-top", box.top < 20);
    moveTo(node, box);
  }
  function moveTo(node, { left, top, width, height }) {
    Object.assign(node.style, {
      left: `${left}px`,
      top: `${top}px`,
      width: `${width}px`,
      height: `${height}px`
    });
  }
  function setColor(node, color) {
    node.style.setProperty("--color", color);
  }
  var screenSize = () => ({ width: innerWidth, height: innerHeight });
  function sizeOf2(node) {
    const { width, height } = node.getBoundingClientRect();
    return { width, height };
  }
  function placeAt(node, { left, top }) {
    node.style.left = `${left}px`;
    node.style.top = `${top}px`;
  }

  // src/content/missing.ts
  var MissingList = class {
    constructor(layer, handlers) {
      this.handlers = handlers;
      this.panel = h(
        "section",
        { className: "card missing", hidden: true },
        closeButton(() => this.open(false)),
        h("strong", {}, "この画面では見つからない指摘"),
        this.list
      );
      this.toggle.addEventListener("click", () => this.open(this.panel.hidden === true));
      layer.root.append(this.panel, this.toggle);
    }
    handlers;
    toggle = h("button", { type: "button", className: "corner missing-toggle", hidden: true });
    list = h("ul");
    panel;
    shown = "";
    get isOpen() {
      return !this.panel.hidden;
    }
    update(items) {
      const key = JSON.stringify(
        items.map(({ annotation, author, stage, missing, reason, widthGap }) => [
          annotation.id,
          annotation.updatedAt,
          author,
          stage,
          missing,
          reason,
          widthGap
        ])
      );
      if (key === this.shown) return;
      this.shown = key;
      this.toggle.textContent = `見つからない指摘 ${items.length}件`;
      this.toggle.hidden = items.length === 0;
      if (items.length === 0) this.open(false);
      this.list.replaceChildren(...items.map((item) => this.createItem(item)));
    }
    open(open) {
      this.panel.hidden = !open;
      this.toggle.ariaExpanded = String(open);
    }
    createItem(item) {
      const { annotation, author, mine, reason, widthGap } = item;
      const problem = h("p", { className: "problem", hidden: true });
      const actions = h("div", { className: "actions" });
      if (mine) {
        const repaste = h("button", { type: "button" }, "貼り直す");
        const edit = h("button", { type: "button" }, "修正する");
        repaste.addEventListener("click", () => {
          this.open(false);
          this.handlers.onRepaste(item);
        });
        edit.addEventListener("click", () => {
          const at = this.toggle.getBoundingClientRect();
          this.open(false);
          this.handlers.onEdit(item, at);
        });
        actions.append(confirmButton("消す", () => this.handlers.onDelete(annotation), problem), edit, repaste);
      }
      const meta = h("div", { className: "meta" }, `${describeSource(item)}・${KIND_LABELS[annotation.kind]}`);
      setColor(meta, colorOf(author.color));
      return h(
        "li",
        {},
        meta,
        h("p", { className: "comment" }, annotation.comment),
        widthGap !== null && h("span", { className: "tag" }, widthGap),
        h("p", { className: "reason" }, reason),
        problem,
        actions
      );
    }
  };

  // src/content/visibility.ts
  var VisibilityList = class {
    constructor(layer, handlers) {
      this.layer = layer;
      this.handlers = handlers;
      this.panel = h(
        "section",
        { className: "card visibility", hidden: true },
        closeButton(() => this.open(false)),
        h("strong", {}, "表示する指摘"),
        this.content
      );
      this.toggle.title = "ページを右クリックして「BugBarkの表示をON/OFF」を選ぶと、このボタンも含めてすべて消せます";
      this.toggle.addEventListener("click", () => this.open(this.panel.hidden === true));
      layer.root.append(this.panel, this.toggle);
    }
    layer;
    handlers;
    toggle = h("button", { type: "button", className: "corner visibility-toggle", hidden: true });
    content = h("div");
    panel;
    rows = [];
    items = [];
    shown = "";
    /** 切り替えを保存している途中の数 */
    saving = 0;
    /** groups は、重なっているものどうしをまとめた指摘 */
    update(people, groups) {
      this.items = groups.flat();
      const key = JSON.stringify([
        people,
        groups.map(
          (group) => group.map(({ annotation, author, stage }) => [annotation.id, annotation.kind, annotation.comment, author, stage])
        )
      ]);
      if (key !== this.shown) {
        this.shown = key;
        this.rows = [];
        this.content.replaceChildren(...this.createContent(people, groups));
      }
      this.toggle.hidden = this.items.length < 2 && !this.items.some(({ hidden }) => hidden);
      if (this.toggle.hidden) this.open(false);
      this.showState();
    }
    showState() {
      if (this.saving > 0) return;
      const shown = new Set(this.items.filter(({ hidden }) => !hidden).map(({ annotation }) => annotation.id));
      for (const { box, ids } of this.rows) {
        const count = ids.filter((id) => shown.has(id)).length;
        box.checked = count === ids.length;
        box.indeterminate = count > 0 && count < ids.length;
      }
      this.toggle.textContent = `表示する指摘 ${shown.size}/${this.items.length}`;
    }
    open(open) {
      if (open === !this.panel.hidden) return;
      this.panel.hidden = !open;
      this.toggle.ariaExpanded = String(open);
      if (open) this.handlers.onOpen();
      else this.handlers.onPoint([]);
    }
    createContent(people, groups) {
      const persons = people.map((person) => {
        const ids = this.items.filter(({ author }) => author.id === person.id).map(({ annotation }) => annotation.id);
        const run = (hidden) => this.handlers.onHidePerson(person.id, hidden);
        return h("li", {}, this.createRow(ids, run, person.color, `${person.name}（${ids.length}件）`));
      });
      const places = groups.map((group) => {
        const items = group.map((item) => this.createItem(item));
        if (items.length === 1) return items[0];
        const label = this.createIdsRow(group, null, `重なっている場所（${group.length}件）`);
        return h("li", {}, label, h("ul", {}, ...items));
      });
      return [
        ...persons.length > 0 ? [h("h2", {}, "人ごと"), h("ul", {}, ...persons)] : [],
        h("h2", {}, "場所と吹き出しごと"),
        h("ul", {}, ...places)
      ];
    }
    createItem(item) {
      const { annotation, author } = item;
      const meta = h("span", { className: "meta line" }, `${describeSource(item)}・${KIND_LABELS[annotation.kind]}`);
      const comment = h("span", { className: "line" }, annotation.comment);
      return h("li", {}, this.createIdsRow([item], author.color, meta, comment));
    }
    createIdsRow(items, color, ...label) {
      const ids = items.map(({ annotation }) => annotation.id);
      return this.createRow(ids, (hidden) => this.handlers.onHide(ids, hidden), color, ...label);
    }
    createRow(ids, run, color, ...label) {
      const box = h("input", { type: "checkbox" });
      box.addEventListener("change", async () => {
        this.saving++;
        try {
          await run(!box.checked);
        } catch (error) {
          this.layer.notify(error instanceof Error ? error.message : "切り替えられませんでした。");
        }
        this.saving--;
        this.showState();
      });
      this.rows.push({ box, ids });
      const row = h("label", {}, box, h("span", {}, ...label));
      if (color !== null) setColor(row, colorOf(color));
      for (const type of ["pointerenter", "focusin"]) row.addEventListener(type, () => this.handlers.onPoint(ids));
      for (const type of ["pointerleave", "focusout"]) row.addEventListener(type, () => this.handlers.onPoint([]));
      return row;
    }
  };

  // src/content/bubbles.ts
  var SVG = "http://www.w3.org/2000/svg";
  var MISSING_DELAY = 1e3;
  var Bubbles = class {
    constructor(layer, handlers) {
      this.layer = layer;
      this.handlers = handlers;
      this.lines.setAttribute("class", "lines");
      this.layer.root.append(this.lines, this.marks, this.balloons);
      this.missingList = new MissingList(layer, handlers);
      this.visibilityList = new VisibilityList(layer, {
        ...handlers,
        onOpen: () => this.updateVisibility(),
        onPoint: (ids) => {
          this.pointed = ids;
          this.reposition();
        }
      });
    }
    layer;
    handlers;
    bubbles = [];
    detail = null;
    resolving = false;
    resolveAgain = false;
    /** 印と吹き出しをつなぐ線と、同じ指摘の印どうしをつなぐ線 */
    lines = document.createElementNS(SVG, "svg");
    /** 吹き出しを、いつもすべての印より手前に出すための入れ物 */
    marks = h("div");
    balloons = h("div");
    missingList;
    visibilityList;
    people = [];
    /** 一覧で選んでいる指摘。どこの指摘か分かるように、隠していても枠を出す */
    pointed = [];
    /** 読んでいる途中や、動かしている途中か */
    get isBusy() {
      const isMoving = this.bubbles.some(({ grabbed, saving }) => grabbed || saving > 0);
      return this.detail !== null || isMoving || this.missingList.isOpen;
    }
    /** 変わったものだけを作り直し、ほかの吹き出しをちらつかせない */
    async show(items, people) {
      this.closeDetail();
      this.people = people;
      const old = this.bubbles;
      this.bubbles = items.map((item) => {
        const previous = old.find(({ annotation }) => annotation.id === item.annotation.id);
        if (previous && isEqual(previous.source, item)) return previous;
        if (previous && isEqual(withoutPosition(previous.source), withoutPosition(item))) {
          return Object.assign(previous, { source: item, annotation: item.annotation });
        }
        const bubble = this.create(item);
        if (previous) takeOver(bubble, previous);
        this.marks.append(...bubble.spots.map(({ node }) => node));
        this.balloons.append(bubble.balloon);
        return bubble;
      });
      for (const bubble of old) {
        if (this.bubbles.includes(bubble)) continue;
        bubble.balloon.remove();
        for (const { node } of bubble.spots) node.remove();
      }
      this.reposition();
      await this.resolve();
    }
    /** 対象の要素を探し直す。同時に何度も呼ばれたら、終わったあとに1回だけやり直す */
    async resolve() {
      this.resolveAgain = true;
      if (this.resolving) return;
      this.resolving = true;
      try {
        while (this.resolveAgain) {
          this.resolveAgain = false;
          await Promise.all(this.spots().map(locate));
          this.reposition();
          this.updateVisibility();
        }
      } finally {
        this.resolving = false;
      }
    }
    /** 位置を調べる処理と、画面を書き換える処理を分けて、何度もページの配置を計算させない */
    reposition() {
      const placements = this.bubbles.map(
        ({ spots }) => spots.map((spot) => {
          const mark = toMark(spot);
          return mark && placeTarget(mark);
        })
      );
      const visible = this.bubbles.map((bubble, i) => {
        const isHidden = bubble.source.hidden;
        const isPointed = this.pointed.includes(bubble.annotation.id);
        bubble.balloon.classList.toggle("pointed", isPointed);
        const found = bubble.spots.flatMap((spot, j) => {
          const placement = placements[i][j];
          if (placement) spot.status = placement.status;
          spot.missingSince = isMissing(spot) ? spot.missingSince ?? performance.now() : null;
          spot.node.hidden = placement?.status !== "visible" || isHidden && !isPointed;
          spot.node.classList.toggle("pointed", isPointed);
          if (placement?.status !== "visible") return [];
          moveTo(spot.node, placement.shown);
          spot.rest.hidden = !placement.rest;
          if (placement.rest) moveTo(spot.rest, placement.rest);
          return [placement];
        });
        updateText(bubble);
        bubble.balloon.hidden = isHidden || found.length === 0;
        return isHidden ? [] : found;
      });
      const isLong = this.bubbles.map(({ excerpt }) => excerpt.scrollHeight > excerpt.clientHeight + 1);
      this.bubbles.forEach(({ more }, i) => {
        more.hidden = !isLong[i];
      });
      const sizes = this.bubbles.map(({ balloon }) => sizeOf2(balloon));
      const lines = [];
      this.bubbles.forEach((bubble, i) => {
        const [first, ...others] = visible[i];
        if (!first) {
          bubble.view = null;
          return;
        }
        const { mark, shown } = first;
        const balloon = placeBalloon(sizes[i], mark, bubble.annotation.balloon, screenSize());
        bubble.view = { mark, balloon };
        placeAt(bubble.balloon, balloon);
        let previous = shown;
        for (const other of others) {
          lines.push(...drawLine("link", previous, other.shown, bubble));
          previous = other.shown;
        }
        const opened = this.detail?.bubble === bubble ? this.placeDetail(this.detail) : null;
        lines.push(...drawLine("leader", shown, opened ?? balloon, bubble));
      });
      this.lines.replaceChildren(...lines);
      this.missingList.update(this.bubbles.filter(({ source }) => !source.hidden).flatMap(toMissingItem));
      if (this.detail && !this.detail.bubble.view) this.closeDetail();
    }
    closeDetail() {
      if (!this.detail) return;
      this.detail.card.remove();
      this.detail.bubble.grabbed = false;
      this.detail.bubble.balloon.classList.remove("opened");
      this.detail = null;
      this.reposition();
    }
    /** 表示を切り替える一覧を、今の並びと重なりに合わせる */
    updateVisibility() {
      const sorted = [...this.bubbles].sort(comparePlace);
      const groups = groupOverlapping(sorted.map(boxesOfBubble));
      this.visibilityList.update(this.people, groups.map((group) => group.map((i) => sorted[i].source)));
    }
    spots() {
      return this.bubbles.flatMap((bubble) => bubble.spots);
    }
    create(source) {
      const { annotation, stage } = source;
      const { targets, comment } = annotation;
      const color = colorOf(source.author.color);
      const numbered = targets.length > 1;
      const meta = h("span", { className: "meta" });
      const tags = h("span", { className: "tags" });
      const excerpt = h("span", { className: "excerpt" }, comment);
      const more = h("span", { className: "more", hidden: true }, "続きを読む");
      const open = h("button", { type: "button", className: "open" }, meta, excerpt, more, tags);
      const className = stage === "draft" ? "balloon draft" : "balloon";
      const balloon = h("div", { className, hidden: true }, open, source.canShare && this.shareButton(annotation));
      setColor(balloon, color);
      const state2 = { view: null, grabbed: false, saving: 0 };
      const bubble = { source, annotation, spots: [], balloon, meta, excerpt, more, tags, ...state2 };
      const toggle = () => {
        const wasOpen = this.detail?.bubble === bubble;
        this.closeDetail();
        if (!wasOpen) this.openDetail(bubble);
      };
      open.addEventListener("click", toggle);
      this.makeMovable(open, bubble);
      bubble.spots = targets.map((target, i) => {
        const dot = h("button", { type: "button", className: "dot" }, numbered && String(i + 1));
        dot.ariaLabel = `${numbered ? `${i + 1}番の対象: ` : ""}${comment}`;
        dot.addEventListener("click", toggle);
        const rest = h("div", { className: "area", hidden: true });
        const node = h(
          "div",
          { className: `bubble${numbered ? " numbered" : ""}${target.area ? " area" : ""}`, hidden: true },
          // 囲みは枠で場所が分かるので、番号が要るときだけ丸を付ける
          (numbered || !target.area) && dot,
          rest
        );
        setColor(node, color);
        return { target, element: null, ranges: [], status: "notFound", changes: [], missingSince: null, node, rest };
      });
      return bubble;
    }
    hideButton({ id }) {
      const title = "自分の画面でだけ、この吹き出しを隠します";
      const button = h("button", { type: "button", className: "hide", title }, "隠す");
      button.addEventListener("click", async () => {
        try {
          await this.handlers.onHide([id], true);
          this.layer.notify("隠しました。左下の「表示する指摘」から、また出せます。");
        } catch (error) {
          this.layer.notify(error instanceof Error ? error.message : "隠せませんでした。");
        }
      });
      return button;
    }
    shareButton(annotation) {
      const button = h("button", { type: "button", className: "share" }, "共有する");
      button.addEventListener("click", async () => {
        button.disabled = true;
        try {
          await this.handlers.onShare(annotation);
        } catch (error) {
          this.layer.notify(error instanceof Error ? error.message : "共有できませんでした。");
          button.disabled = false;
        }
      });
      return button;
    }
    /** 吹き出しだけを動かす。指している場所は変わらない */
    makeMovable(handle, bubble) {
      let from = null;
      let before = bubble.annotation;
      makeDraggable(handle, {
        onStart: () => {
          bubble.grabbed = true;
          before = bubble.annotation;
          const { detail } = this;
          from = detail?.bubble === bubble ? detail.card.getBoundingClientRect() : bubble.view?.balloon ?? null;
          if (detail?.bubble === bubble) detail.moved = true;
        },
        onMove: (by) => {
          if (!from || !bubble.view) return;
          const center = centerOf(bubble.view.mark);
          const balloon = { x: from.left + by.x - center.x, y: from.top + by.y - center.y };
          bubble.annotation = { ...bubble.annotation, balloon };
          this.reposition();
        },
        onDrop: () => {
          bubble.grabbed = false;
          const { balloon } = bubble.annotation;
          if (!balloon || bubble.annotation === before) return;
          bubble.saving++;
          this.handlers.onMoveBalloon(bubble.annotation, balloon).catch((error) => {
            bubble.annotation = before;
            this.reposition();
            this.layer.notify(error instanceof Error ? error.message : "位置を保存できませんでした。");
          }).finally(() => {
            bubble.saving--;
          });
        }
      });
    }
    openDetail(bubble) {
      const { annotation, source } = bubble;
      const color = colorOf(source.author.color);
      const field = (title, text) => text ? h("div", { className: "field" }, h("strong", {}, title), h("p", {}, text)) : null;
      const problem = h("p", { className: "problem", hidden: true });
      const handle = h("div", { className: "meta handle", title: "つかんで動かせます" }, summarize(bubble));
      const card = h(
        "div",
        { className: "card detail" },
        closeButton(() => this.closeDetail()),
        this.hideButton(annotation),
        handle,
        h("p", { className: "comment" }, annotation.comment),
        field("操作手順", annotation.steps),
        field("期待する動き", annotation.expected),
        field("指摘したあとの変更", describeChanges(bubble)),
        field("画面の幅", widthGapOf(annotation)),
        problem
      );
      this.makeMovable(card, bubble);
      setColor(card, color);
      if (source.mine) {
        const edit = h("button", { type: "button" }, "修正する");
        edit.addEventListener("click", () => {
          const at = bubble.view?.mark ?? card.getBoundingClientRect();
          this.closeDetail();
          this.handlers.onEdit(toLocated(bubble), at);
        });
        const remove = confirmButton("消す", () => this.handlers.onDelete(annotation), problem);
        const share = source.canShare && this.shareButton(annotation);
        card.append(h("div", { className: "actions" }, remove, edit, share));
      }
      this.detail = { bubble, card, moved: false };
      bubble.balloon.classList.add("opened");
      this.layer.root.append(card);
      this.reposition();
    }
    placeDetail({ bubble, card, moved }) {
      if (!bubble.view) return null;
      const { mark, balloon } = bubble.view;
      const size = sizeOf2(card);
      const box = moved ? placeBalloon(size, mark, bubble.annotation.balloon, screenSize()) : placeDetail(size, balloon, mark, screenSize());
      placeAt(card, box);
      return box;
    }
  };
  function withoutPosition({ annotation, ...rest }) {
    return { ...rest, annotation: { ...annotation, balloon: null, updatedAt: "" } };
  }
  function takeOver(bubble, previous) {
    bubble.spots.forEach((spot, i) => {
      const known = previous.spots[i];
      if (!known || !isEqual(known.target, spot.target)) return;
      const { element, ranges, status, changes, missingSince } = known;
      Object.assign(spot, { element, ranges, status, changes, missingSince });
    });
  }
  function updateText(bubble) {
    const summary = summarize(bubble);
    if (bubble.meta.textContent !== summary) bubble.meta.textContent = summary;
    const tags = tagsOf(bubble);
    if (bubble.tags.dataset.key === tags.join()) return;
    bubble.tags.dataset.key = tags.join();
    bubble.tags.replaceChildren(...tags.map((tag) => h("span", { className: "tag" }, tag)));
  }
  async function locate(spot) {
    const result = await resolveTarget(spot.target, document, hash);
    if (result.status !== "found") {
      spot.element = null;
      spot.ranges = [];
      spot.status = result.status;
      spot.changes = [];
      return;
    }
    const { width, height } = result.element.getBoundingClientRect();
    const { viewport, os } = currentEnvironment();
    spot.changes = width > 0 && height > 0 ? await detectChanges(
      result.element,
      spot.target,
      { size: { width, height }, viewportWidth: viewport.width, os },
      hash
    ) : [];
    spot.element = result.element;
    spot.ranges = spot.target.text ? findRanges(result.element, spot.target.text) : [];
  }
  function boxesOfBubble({ spots }) {
    const first = spots.find(({ status }) => status === "visible" || status === "offscreen");
    const mark = first && toMark(first);
    return mark ? boxesOf(mark).filter((box) => box !== void 0) : [];
  }
  function comparePlace(a, b) {
    const [from, to] = [a, b].map(({ spots }) => spots.find(({ element }) => element)?.element);
    if (!from || !to) return Number(!from) - Number(!to);
    if (from === to) return 0;
    return from.compareDocumentPosition(to) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
  }
  function toMark({ element, target, ranges }) {
    return element && { element, place: target, ranges };
  }
  function isMissing({ status }) {
    return status === "hidden" || status === "ambiguous" || status === "notFound";
  }
  function toLocated({ source, annotation, spots }) {
    return {
      ...source,
      annotation,
      marks: spots.map(toMark),
      missing: spots.flatMap((spot, i) => isMissing(spot) ? [i] : [])
    };
  }
  function toMissingItem(bubble) {
    const now = performance.now();
    const missing = bubble.spots.filter(
      ({ missingSince }) => missingSince !== null && now - missingSince >= MISSING_DELAY
    );
    if (missing.length === 0) return [];
    const total = bubble.spots.length;
    const scope = total > 1 ? `${total}か所のうち${missing.length}か所: ` : "";
    return [
      {
        ...toLocated(bubble),
        reason: scope + describeReason(missing),
        widthGap: widthGapOf(bubble.annotation)
      }
    ];
  }
  function describeReason(missing) {
    if (missing.every(({ status }) => status === "hidden")) {
      return "閉じているメニューやポップアップの中にあります。開くと、元の場所に出ます。";
    }
    if (missing.some(({ status }) => status === "ambiguous")) {
      return "似た要素はありますが、同じものか確信が持てません。";
    }
    return "要素が見つかりません。消えたか、まだ開いていないメニューの中にあります。";
  }
  function summarize({ source, annotation, spots }) {
    const missing = spots.filter(isMissing).length;
    const places = spots.length > 1 ? `・${spots.length}か所` : "";
    const note = spots.length > 1 && missing > 0 ? `（${missing}か所は見つかりません）` : "";
    return `${describeSource(source)}・${KIND_LABELS[annotation.kind]}${places}${note}`;
  }
  function tagsOf({ annotation, spots }) {
    const changed = spots.some(({ changes }) => changes.length > 0);
    const gap = widthGapOf(annotation);
    return [...changed ? ["変更あり"] : [], ...gap ? [gap] : []];
  }
  function widthGapOf({ viewport }) {
    return describeWidthGap(viewport.width, innerWidth);
  }
  function describeChanges({ spots }) {
    const lines = spots.flatMap(({ changes }, i) => {
      if (changes.length === 0) return [];
      const names = changes.map((change) => CHANGE_LABELS[change]).join("、");
      return [spots.length > 1 ? `${i + 1}番: ${names}` : names];
    });
    return lines.join("\n") || null;
  }
  function drawLine(className, from, to, { source }) {
    const ends = connect(from, to);
    if (!ends) return [];
    const line = document.createElementNS(SVG, "line");
    const [start2, end] = ends;
    const attributes = { class: className, x1: start2.x, y1: start2.y, x2: end.x, y2: end.y };
    for (const [name, value] of Object.entries(attributes)) line.setAttribute(name, String(value));
    setColor(line, colorOf(source.author.color));
    return [line];
  }

  // src/content/form.ts
  var Form = class {
    constructor(layer) {
      this.layer = layer;
    }
    layer;
    closeCurrent = null;
    card = null;
    targetList = h("div");
    problem = h("p");
    place = pointBox({ x: 0, y: 0 });
    get isOpen() {
      return this.closeCurrent !== null;
    }
    close() {
      this.closeCurrent?.();
      this.closeCurrent = null;
      this.card = null;
    }
    /** 要素を選び足す間は、書きかけの内容を残したまま隠す */
    hide() {
      if (this.card) this.card.hidden = true;
    }
    reveal(at = this.place) {
      if (!this.card) return;
      this.place = at;
      this.card.hidden = false;
      this.arrange();
    }
    showProblem(text) {
      this.problem.textContent = text;
      this.problem.hidden = false;
      this.arrange();
    }
    /** 選んだ場所の番号を並べる。found は、今のページで見つかっているかどうか */
    showTargets(targets, { onReplace, onRemove }) {
      this.targetList.replaceChildren(
        ...targets.map(({ found }, i) => {
          const label = found ? `${i + 1}` : `${i + 1}（見つかりません）`;
          const replace = h("button", { type: "button", className: "replace" }, "選び直す");
          replace.ariaLabel = `${i + 1}番の場所を選び直す`;
          replace.addEventListener("click", () => onReplace(i));
          const remove = h("button", { type: "button", className: "remove" }, "×");
          remove.ariaLabel = remove.title = `${i + 1}番の場所を外す`;
          remove.addEventListener("click", () => onRemove(i));
          return h("span", { className: "target" }, label, replace, targets.length > 1 && remove);
        })
      );
      this.arrange();
    }
    arrange() {
      if (!this.card || this.card.hidden) return;
      placeAt(this.card, placeForm(sizeOf2(this.card), this.place, screenSize()));
    }
    open({ at, initial, saveLabel, onAddTarget, onSave, onClose }) {
      this.close();
      this.place = at;
      const radios = KINDS.map(
        (kind) => h("input", { type: "radio", name: "kind", value: kind, checked: initial?.kind === kind })
      );
      const comment = h("textarea", { rows: 3, value: initial?.comment ?? "" });
      const steps = h("textarea", { rows: 2, value: initial?.steps ?? "" });
      const expected = h("textarea", { rows: 2, value: initial?.expected ?? "" });
      const bugFields = h(
        "div",
        { className: "bug-fields" },
        h("label", {}, h("span", {}, "操作手順（任意）"), steps),
        h("label", {}, h("span", {}, "期待する動き（任意）"), expected)
      );
      const problem = h("p", { className: "problem", hidden: true });
      problem.setAttribute("role", "alert");
      this.problem = problem;
      this.targetList = h("div", { className: "targets" });
      const add = h("button", { type: "button", className: "add" }, "＋ 場所を追加");
      add.addEventListener("click", onAddTarget);
      const save = h("button", { type: "submit", className: "primary" }, saveLabel);
      const cancel = h("button", { type: "button" }, "やめる");
      const card = h(
        "form",
        { className: "card form", noValidate: true },
        h("div", { className: "target-row" }, h("span", {}, "対象"), this.targetList, add),
        h(
          "fieldset",
          {},
          h("legend", {}, "種類"),
          h(
            "div",
            { className: "kinds" },
            ...radios.map((radio) => h("label", {}, radio, h("span", {}, KIND_LABELS[radio.value])))
          )
        ),
        h("label", {}, h("span", {}, "コメント"), comment),
        bugFields,
        problem,
        h("div", { className: "actions" }, cancel, save)
      );
      const selected = () => radios.find((radio) => radio.checked)?.value;
      const refresh = () => {
        bugFields.hidden = selected() !== "bug";
        this.arrange();
      };
      card.addEventListener("pointerdown", () => {
        const before = sizeOf2(card);
        const settle = () => {
          if (!isEqual(sizeOf2(card), before)) this.arrange();
        };
        window.addEventListener("pointerup", settle, { capture: true, once: true });
      });
      for (const radio of radios) radio.addEventListener("change", refresh);
      card.addEventListener("input", () => {
        problem.hidden = true;
      });
      cancel.addEventListener("click", () => this.close());
      card.addEventListener("submit", async (event) => {
        event.preventDefault();
        const kind = selected();
        const input = { kind, comment: comment.value, steps: steps.value, expected: expected.value };
        const missing = findInputProblem(input);
        if (missing || !kind) return this.showProblem(missing ?? "");
        save.disabled = true;
        try {
          await onSave({ ...input, kind });
          if (card.isConnected) this.close();
        } catch (error) {
          this.showProblem(error instanceof Error ? error.message : "保存できませんでした。");
          save.disabled = false;
        }
      });
      this.closeCurrent = () => {
        card.remove();
        onClose?.();
      };
      this.card = card;
      this.layer.root.append(card);
      refresh();
      (initial ? comment : radios[0])?.focus();
    }
  };

  // src/content/selection.ts
  function select(element, drawn) {
    const { width, height } = element.getBoundingClientRect();
    const { viewport, os } = currentEnvironment();
    const reference = referenceBox(element);
    const place = {
      offset: toRatio(reference, centerOf(drawn)),
      area: drawn.width > 0 ? toArea(reference, drawn) : null,
      text: recordText(element, drawn)
    };
    const target = describeTarget(
      element,
      place,
      { width, height },
      { viewportWidth: viewport.width, os },
      hash
    );
    target.catch(() => {
    });
    return { target, mark: { element, place, ranges: place.text ? findRanges(element, place.text) : [] } };
  }
  var selectPoint = (element, x, y) => select(element, pointBox({ x, y }));
  var SAMPLES = 9;
  function findAnchor2(drawn, elementAt) {
    const found = /* @__PURE__ */ new Set();
    for (let row = 0; row < SAMPLES; row++) {
      for (let column = 0; column < SAMPLES; column++) {
        const x = drawn.left + drawn.width * (column + 0.5) / SAMPLES;
        const y = drawn.top + drawn.height * (row + 0.5) / SAMPLES;
        let node = elementAt(x, y);
        while (node && node !== document.documentElement && !found.has(node)) {
          found.add(node);
          node = getComputedStyle(node).position === "fixed" ? null : node.parentElement;
        }
      }
    }
    let best = null;
    let bestScore = 0;
    for (const element of found) {
      const score = similarity(drawn, referenceBox(element));
      if (score > bestScore) [best, bestScore] = [element, score];
    }
    return best;
  }

  // src/content/picker.ts
  var MIN_SIZE2 = 14;
  function draw(from, to) {
    const width = Math.max(Math.abs(to.x - from.x), MIN_SIZE2);
    const height = Math.max(Math.abs(to.y - from.y), MIN_SIZE2);
    return { left: (from.x + to.x - width) / 2, top: (from.y + to.y - height) / 2, width, height };
  }
  var Picker = class {
    constructor(layer) {
      this.layer = layer;
    }
    layer;
    stopCurrent = null;
    get isActive() {
      return this.stopCurrent !== null;
    }
    start({ guide: text, onPick, onCancel }) {
      this.stop();
      this.layer.clearNotice();
      const curtain = h("div", { className: "curtain" });
      const guide = h("div", { className: "guide" }, text);
      const frame = h("div", { className: "area", hidden: true });
      let from = null;
      let picked = null;
      const drawnTo = ({ clientX: x, clientY: y }) => {
        if (!from || Math.hypot(x - from.x, y - from.y) < DRAG_START) return null;
        return draw(from, { x, y });
      };
      const onMove = (event) => {
        const drawn = drawnTo(event);
        frame.hidden = !drawn;
        if (drawn) moveTo(frame, drawn);
      };
      const onDown = (event) => {
        if (event.button !== 0) return;
        const { clientX: x, clientY: y } = event;
        const element = this.elementAt(x, y);
        from = { x, y };
        picked = element && {
          selection: selectPoint(element, x, y),
          at: { left: x, top: y, width: 0, height: 0 }
        };
        curtain.setPointerCapture(event.pointerId);
      };
      const onUp = (event) => {
        const drawn = drawnTo(event);
        from = null;
        frame.hidden = true;
        if (!drawn) return;
        const element = findAnchor2(drawn, (x, y) => this.elementAt(x, y));
        picked = element && { selection: select(element, drawn), at: drawn };
      };
      const onClick = (event) => {
        event.preventDefault();
        if (!picked) return;
        finish();
        onPick(picked.selection, picked.at);
      };
      const onKey = (event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopImmediatePropagation();
        this.stop();
      };
      const finish = () => {
        window.removeEventListener("keydown", onKey, true);
        curtain.remove();
        guide.remove();
        frame.remove();
        this.stopCurrent = null;
      };
      curtain.addEventListener("pointermove", onMove);
      curtain.addEventListener("pointerdown", onDown);
      curtain.addEventListener("pointerup", onUp);
      curtain.addEventListener("click", onClick);
      curtain.addEventListener("mousedown", (event) => event.preventDefault());
      window.addEventListener("keydown", onKey, true);
      this.layer.root.append(curtain, frame, guide);
      this.stopCurrent = () => {
        finish();
        onCancel?.();
      };
    }
    stop() {
      this.stopCurrent?.();
    }
    elementAt(x, y) {
      const element = document.elementsFromPoint(x, y).find((found) => found !== this.layer.host);
      if (!element) return null;
      const icon = element instanceof SVGElement ? element.closest("svg") : null;
      const picked = icon ?? element;
      return picked === document.documentElement ? document.body : picked;
    }
  };

  // src/content/main.ts
  var RESOLVE_INTERVAL = 400;
  var WATCH_INTERVAL = 500;
  var state = globalThis;
  if (!state.__bugbarkStarted) {
    state.__bugbarkStarted = true;
    start().catch(async (error) => {
      if (await isOutdated()) new Layer().notify(OUTDATED);
      else console.warn("BugBark:", error);
    });
  }
  async function start() {
    const ready = setup();
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (sender.id !== chrome.runtime.id) return false;
      const respond = (run) => {
        ready.then(run, () => {
        });
        sendResponse({ ok: true });
      };
      if (message.type === START_PICKING) respond((app) => app.pick());
      if (message.type === BOARD_CHANGED) respond((app) => app.refresh());
      if (message.type === TOGGLE_DISPLAY) respond((app) => app.toggleDisplay());
      return false;
    });
    await ready;
  }
  async function setup() {
    let session = await send("getSession", {});
    const currentPage = () => toPageRef(location.href, session.config.pageKeys);
    const isSame = (a, b) => isSamePage(a, b, session.config);
    let page = currentPage();
    let isStale = false;
    const layer = new Layer();
    const picker = new Picker(layer);
    const form = new Form(layer);
    let addTarget = null;
    const isWriting = () => {
      if (form.isOpen) layer.notify("入力中の指摘を、先に保存するか「やめる」を押してください。");
      return form.isOpen;
    };
    const bubbles = new Bubbles(layer, {
      onEdit: ({ annotation, marks, stage }, at) => {
        if (isWriting()) return;
        const original = annotation.targets.map((target, i) => ({
          target: Promise.resolve(target),
          mark: marks[i] ?? null
        }));
        const selected = [...original];
        openForm({
          at,
          page: annotation.page,
          initial: annotation,
          saveLabel: stage === "draft" ? "下書きに保存" : "保存して共有",
          selected,
          save: (input, targets) => {
            const isKept = selected.some((selection) => original.includes(selection));
            const environment = isKept ? void 0 : currentEnvironment();
            return send("updateAnnotation", { id: annotation.id, input, targets, environment });
          }
        });
      },
      onDelete: async (annotation) => {
        await send("deleteAnnotation", { id: annotation.id });
        await load();
      },
      onShare: async ({ id }) => {
        await send("shareDraft", { id });
        await load();
      },
      onRepaste: (located) => {
        if (!isWriting()) repaste(located);
      },
      onMoveBalloon: async ({ id }, balloon) => {
        await send("moveBalloon", { id, balloon });
      },
      onHidePerson: async (personId, hidden) => {
        await send("setHidden", { personId, hidden });
        await load();
      },
      onHide: async (ids, hidden) => {
        await send("setItemsHidden", { ids, hidden });
        await load();
      }
    });
    async function load(canShow = () => true) {
      const requested = page;
      const { items, people } = await send("listAnnotations", { page: requested });
      if (requested !== page) return;
      if (canShow()) await bubbles.show(items, people);
      else isStale = true;
    }
    const canRefresh = () => !document.hidden && !form.isOpen && !picker.isActive && !bubbles.isBusy;
    async function refresh() {
      isStale = !canRefresh();
      if (isStale) return;
      session = await send("getSession", {});
      page = currentPage();
      await load(canRefresh);
    }
    function setHidden(hidden) {
      if (hidden) picker.stop();
      layer.setHidden(hidden);
      bubbles.reposition();
    }
    function pick() {
      if (layer.isHidden) setHidden(false);
      if (form.isOpen) {
        if (!picker.isActive) addTarget?.();
        return;
      }
      bubbles.closeDetail();
      picker.start({
        guide: "指摘したい場所をドラッグで囲むか、クリックしてください（Escでやめる）",
        onPick: (selection, at) => {
          const context = { page: currentPage(), ...currentEnvironment() };
          openForm({
            at,
            page: context.page,
            saveLabel: "下書きに保存",
            selected: [selection],
            save: async (input, targets) => {
              await send("createDraft", { input, context: { ...context, targets } });
              if (session.joined) layer.notify("下書きに保存しました。吹き出しの「共有する」を押すと、チームに届きます。");
            }
          });
        }
      });
    }
    function repaste({ annotation, marks, missing }) {
      const replaced = /* @__PURE__ */ new Map();
      const outline = () => layer.outline(
        marks.map((mark, i) => (missing.includes(i) ? null : mark) ?? replaced.get(i)?.mark ?? null)
      );
      const save = async () => {
        if (!isSame(currentPage(), annotation.page)) {
          throw new Error("別のページに移ったため、貼り直しをやめました。");
        }
        const targets = await Promise.all(
          annotation.targets.map((target, i) => replaced.get(i)?.target ?? target)
        );
        const environment = replaced.size === targets.length ? currentEnvironment() : void 0;
        await send("updateAnnotation", { id: annotation.id, input: annotation, targets, environment });
        await load();
      };
      const next = () => {
        outline();
        const index = missing[replaced.size];
        if (index === void 0) {
          layer.outline([]);
          save().catch(
            (error) => layer.notify(error instanceof Error ? error.message : "貼り直せませんでした。")
          );
          return;
        }
        const which = marks.length > 1 ? `${index + 1}番の` : "";
        picker.start({
          guide: `${which}新しい場所をドラッグで囲むか、クリックしてください（Escでやめる）`,
          onPick: (selection) => {
            replaced.set(index, selection);
            next();
          },
          onCancel: () => layer.outline([])
        });
      };
      bubbles.closeDetail();
      next();
    }
    function openForm({ at, page: formPage, initial, saveLabel, selected, save }) {
      form.close();
      const refresh2 = () => {
        layer.outline(selected.map(({ mark }) => mark));
        form.showTargets(
          selected.map(({ mark }) => ({ found: mark !== null })),
          {
            onReplace: choose2,
            onRemove: (index) => {
              selected.splice(index, 1);
              refresh2();
            }
          }
        );
      };
      const canChoose = () => {
        if (isSame(currentPage(), formPage)) return true;
        form.showProblem("別のページに移ったため、場所を選べません。元のページに戻ってください。");
        return false;
      };
      const choose2 = (index) => {
        if (!canChoose()) return;
        form.hide();
        const what = index < selected.length ? "新しい場所" : "一緒に指摘したい場所";
        picker.start({
          guide: `${what}をドラッグで囲むか、クリックしてください（Escで入力に戻る）`,
          onPick: (selection, at2) => {
            form.reveal(at2);
            if (!canChoose()) return;
            selected[index] = selection;
            refresh2();
          },
          onCancel: () => form.reveal()
        });
      };
      addTarget = () => choose2(selected.length);
      form.open({
        at,
        initial,
        saveLabel,
        onAddTarget: addTarget,
        onClose: () => {
          addTarget = null;
          layer.outline([]);
        },
        onSave: async (input) => {
          await save(input, await Promise.all(selected.map(({ target }) => target)));
          await load();
        }
      });
      refresh2();
    }
    watchPage({
      onMove: () => {
        bubbles.reposition();
        layer.updateOutline();
      },
      onChange: () => {
        layer.attach();
        return bubbles.resolve();
      },
      onPopup: () => layer.raise(),
      onTick: async () => {
        layer.attach();
        const next = currentPage();
        if (isSame(next, page)) {
          if (isStale) await refresh();
          return;
        }
        page = next;
        picker.stop();
        await load();
      }
    });
    await load();
    return { pick, refresh: () => refresh().catch(report), toggleDisplay: () => setHidden(!layer.isHidden) };
  }
  function report(error) {
    if (isConnected()) console.warn("BugBark:", error);
  }
  function watchPage(handlers) {
    let frame = 0;
    let timer = 0;
    const move = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        handlers.onMove();
      });
    };
    const change = () => {
      move();
      timer ||= window.setTimeout(() => {
        timer = 0;
        if (isConnected()) handlers.onChange().catch(report);
      }, RESOLVE_INTERVAL);
    };
    window.addEventListener("scroll", move, { capture: true, passive: true });
    window.addEventListener("resize", change);
    document.fonts.addEventListener("loadingdone", change);
    document.addEventListener(
      "toggle",
      (event) => {
        if (event.target instanceof Element && event.target.localName === HOST_TAG) return;
        if (event.newState === "open") handlers.onPopup();
        change();
      },
      { capture: true }
    );
    window.addEventListener("load", change, { capture: true });
    const observer = new MutationObserver(change);
    observer.observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
    const interval = window.setInterval(() => {
      if (!isConnected()) {
        observer.disconnect();
        window.clearInterval(interval);
        return;
      }
      if (document.hidden) return;
      move();
      handlers.onTick().catch(report);
    }, WATCH_INTERVAL);
  }
})();
