import type { Changes, MemberInfo, Post, Rejection, SharedItem, Team } from "../sync/protocol";
import { pickPoint } from "./annotation";
import { isEqual } from "./equal";
import { cleanPage, isSamePage } from "./page";
import { canModify } from "./permission";
import type { Annotation, Config, PageRef, Person, PersonView, Point, Posted, Stage } from "./types";

/** 共有したが、中継にまだ届いていない変更。null は消したもの */
export type Outbox = Record<string, Annotation | null>;

/**
 * このPCにある指摘のすべて。
 * 画面に出すのは、共有済みの指摘に、まだ届いていない自分の変更と下書きを重ねたもの。
 */
export interface Board {
  drafts: Annotation[];
  outbox: Outbox;
  /** 中継から受け取った指摘。rev は、どこまで受け取ったかの印 */
  shared: { relayId: string | null; rev: number; items: Record<string, SharedItem> };
  team: (Team & { me: MemberInfo }) | null;
  /** ほかの人の吹き出しを、このPCだけで動かした位置（F-42） */
  balloons: Record<string, Point>;
  /** 表示をOFFにした人の番号（F-07） */
  hidden: string[];
  /** 人ごとの設定とは別に、1件ずつ決めた表示。true なら隠す */
  itemHidden: Record<string, boolean>;
}

export const EMPTY_BOARD: Board = {
  drafts: [],
  outbox: {},
  shared: { relayId: null, rev: 0, items: {} },
  team: null,
  balloons: {},
  hidden: [],
  itemHidden: {},
};

const GONE = "この指摘は、すでに消されています。";

/** 参加する前は、下書きだけを扱う名前のない人とみなす */
const ownId = ({ team }: Board): string => team?.me.id ?? "me";

export function addDraft(board: Board, annotation: Annotation): Board {
  const next = { ...board, drafts: [...board.drafts, annotation] };
  // 自分の表示をOFFにしたまま書いても、書いたものが見えなくならないようにする
  return board.hidden.includes(ownId(board)) ? setItemsHidden(next, [annotation.id], false) : next;
}

/** 直したり消したりしてよい、自分の指摘を探す */
export function findMine(board: Board, id: string): Annotation {
  const draft = board.drafts.find((annotation) => annotation.id === id);
  if (draft) return draft;
  if (id in board.outbox) return board.outbox[id] ?? fail(GONE);
  const item = board.shared.items[id];
  if (!item) return fail(GONE);
  return canModify(item.author, ownId(board)) ? item.annotation : fail("ほかの人の指摘は変えられません。");
}

/** 下書きはその場で直し、共有したものは中継にも送る */
export function replaceMine(board: Board, annotation: Annotation): Board {
  const { id } = findMine(board, annotation.id);
  if (board.drafts.some((draft) => draft.id === id)) {
    return { ...board, drafts: board.drafts.map((draft) => (draft.id === id ? annotation : draft)) };
  }
  return { ...board, outbox: { ...board.outbox, [id]: annotation } };
}

export function removeMine(board: Board, id: string): Board {
  findMine(board, id);
  if (board.drafts.some((draft) => draft.id === id)) {
    return { ...board, drafts: board.drafts.filter((draft) => draft.id !== id) };
  }
  return { ...board, outbox: { ...board.outbox, [id]: null } };
}

export function isOthers(board: Board, id: string): boolean {
  const item = board.shared.items[id];
  return item !== undefined && !canModify(item.author, ownId(board));
}

/** ほかの人の吹き出しの、このPCでの見え方だけを変える */
export function moveView(board: Board, id: string, balloon: Point): Board {
  return { ...board, balloons: { ...board.balloons, [id]: pickPoint(balloon) } };
}

/** その人の指摘を、すべて同じ表示にそろえる。1件ずつ決めた分は取り消す */
export function setHidden(board: Board, personId: string, hidden: boolean): Board {
  const others = board.hidden.filter((id) => id !== personId);
  const authors = authorsOf(board);
  const rest = Object.entries(board.itemHidden).filter(([id]) => authors.get(id) !== personId);
  return { ...board, hidden: hidden ? [...others, personId] : others, itemHidden: Object.fromEntries(rest) };
}

/** 人ごとの設定はそのままにして、選んだ指摘だけの表示を変える */
export function setItemsHidden(board: Board, ids: string[], hidden: boolean): Board {
  const authors = authorsOf(board);
  const itemHidden = { ...board.itemHidden };
  for (const id of ids) {
    const author = authors.get(id);
    if (author === undefined) continue;
    if (board.hidden.includes(author) === hidden) delete itemHidden[id];
    else itemHidden[id] = hidden;
  }
  return { ...board, itemHidden };
}

const authorsOf = (board: Board) => new Map(allEntries(board).map(({ author, annotation }) => [annotation.id, author]));

/** 下書きを送信待ちに移す（F-10）。id がなければ、まとめて全部 */
export function shareDrafts(board: Board, id?: string): Board {
  const { team } = board;
  if (!team) return fail("先に「設定とメンバー」で、チームに参加してください。");
  const chosen = board.drafts.filter((draft) => id === undefined || draft.id === id);
  if (chosen.length === 0) return board;
  const cleaned = chosen.map((draft) => ({ ...draft, page: cleanPage(draft.page, team.config.pageKeys) }));
  const added = Object.fromEntries(cleaned.map((draft) => [draft.id, draft]));
  return {
    ...board,
    drafts: board.drafts.filter((draft) => !chosen.includes(draft)),
    outbox: { ...board.outbox, ...added },
  };
}

export function toPost(outbox: Outbox): Post {
  const entries = Object.entries(outbox);
  return {
    annotations: entries.flatMap(([, annotation]) => annotation ?? []),
    deleted: entries.flatMap(([id, annotation]) => (annotation ? [] : [id])),
  };
}

/** 中継に届いた分を、送信待ちから外す。送っている間に直したものは残し、もう一度送る */
export function settle(board: Board, sent: Outbox, rejected: Rejection[]): Board {
  const isSettled = (id: string) => id in sent && isEqual(board.outbox[id], sent[id]);
  // 受け付けられなかったものは、書いた内容を失わないよう下書きに戻す
  const returned = rejected.flatMap(({ id }) => {
    const annotation = isSettled(id) && !board.shared.items[id] ? sent[id] : null;
    return annotation ? [annotation] : [];
  });
  return {
    ...board,
    drafts: returned.length > 0 ? [...board.drafts, ...returned] : board.drafts,
    outbox: Object.fromEntries(Object.entries(board.outbox).filter(([id]) => !isSettled(id))),
  };
}

/** 参加したとき、メンバーや設定が変わったとき */
export function receiveTeam(board: Board, team: NonNullable<Board["team"]>): Board {
  if (isEqual(board.team, team)) return board;
  const next = { ...board, team };
  const isSameRelay = board.shared.relayId === team.relayId;
  if (!isSameRelay) {
    next.shared = { relayId: team.relayId, rev: 0, items: {} };
    next.balloons = {};
    next.hidden = [];
    next.itemHidden = {};
  }
  if (!board.team || (isSameRelay && board.team.me.id === team.me.id)) return next;
  // 別の中継や別の人として参加し直したら、送信待ちを勝手に送らず、下書きに戻す。
  // 前の人の名前で共有済みのものは、もう直せないので戻さない
  const waiting = toPost(board.outbox).annotations.filter(({ id }) => !(id in next.shared.items));
  next.drafts = [...board.drafts, ...waiting];
  next.outbox = {};
  return next;
}

export function receiveChanges(board: Board, changes: Changes): Board {
  if (changes.relayId !== board.shared.relayId) return board;
  const items = changes.full ? {} : { ...board.shared.items };
  for (const item of changes.items) items[item.annotation.id] = item;
  for (const id of changes.deleted) delete items[id];
  const next = { ...board, shared: { relayId: changes.relayId, rev: changes.rev, items } };
  const authors = authorsOf(next);
  return {
    ...next,
    balloons: keep(board.balloons, (id) => id in items),
    itemHidden: keep(board.itemHidden, (id) => authors.has(id)),
  };
}

/** もうない指摘の分を外す。外すものがなければ、保存し直さないように同じものを返す */
function keep<T>(record: Record<string, T>, isKept: (id: string) => boolean): Record<string, T> {
  const kept = Object.entries(record).filter(([id]) => isKept(id));
  return kept.length < Object.keys(record).length ? Object.fromEntries(kept) : record;
}

interface Entry extends SharedItem {
  stage: Stage;
}

function allEntries(board: Board): Entry[] {
  const me = ownId(board);
  const own = (annotation: Annotation, stage: Stage): Entry => ({ author: me, annotation, stage });
  const drafts = new Set(board.drafts.map(({ id }) => id));
  return [
    ...Object.entries(board.shared.items)
      .filter(([id]) => !(id in board.outbox) && !drafts.has(id))
      .map(([, item]): Entry => ({ ...item, stage: "shared" })),
    ...toPost(board.outbox).annotations.map((annotation) => own(annotation, "waiting")),
    ...board.drafts.map((annotation) => own(annotation, "draft")),
  ];
}

export function personOf({ team }: Board, id: string): Person {
  const known = team?.members.find((member) => member.id === id);
  return known ?? { id, name: team ? "名前の分からない人" : "", color: 0 };
}

function entriesOn(board: Board, page: PageRef, config: Config): Entry[] {
  return allEntries(board).filter(({ annotation }) =>
    isSamePage(cleanPage(annotation.page, config.pageKeys), page, config),
  );
}

/** 指摘のある人を、メンバーの順に並べる。参加するまでは、人を区別しない */
function listPeople(board: Board, entries: Entry[]): Person[] {
  if (!board.team) return [];
  const authors = [...new Set(entries.map(({ author }) => author))];
  const order = new Map(board.team.members.map(({ id }, i) => [id, i]));
  authors.sort((a, b) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity));
  return authors.map((id) => personOf(board, id));
}

/** そのページに指摘のある人 */
export const peopleOn = (board: Board, page: PageRef, config: Config): Person[] =>
  listPeople(board, entriesOn(board, page, config));

/** そのページの指摘。表示をOFFにしたものも、戻せるように入れる */
export function listFor(board: Board, page: PageRef, config: Config): Posted[] {
  return entriesOn(board, page, config)
    .sort((a, b) => compare(a.annotation, b.annotation))
    .map(({ author, annotation, stage }) => {
      const mine = canModify(author, ownId(board));
      const moved = mine ? undefined : board.balloons[annotation.id];
      return {
        annotation: moved ? { ...annotation, balloon: moved } : annotation,
        author: personOf(board, author),
        stage,
        mine,
        canShare: stage === "draft" && board.team !== null,
        hidden: board.itemHidden[annotation.id] ?? board.hidden.includes(author),
      };
    });
}

/** アイコンの画面と設定ページに出す、共有の状況 */
export interface Sharing {
  drafts: number;
  waiting: number;
  shared: number;
  /** 指摘のある人 */
  people: PersonView[];
  /** まだ参加していなければ null */
  config: Config | null;
}

export function summarize(board: Board): Sharing {
  return {
    drafts: board.drafts.length,
    waiting: Object.keys(board.outbox).length,
    shared: Object.keys(board.shared.items).length,
    people: listPeople(board, allEntries(board)).map((person) => ({
      ...person,
      hidden: board.hidden.includes(person.id),
    })),
    config: board.team?.config ?? null,
  };
}

/** 古い順。同じ日時のものは番号の順にして、いつも同じ並びにする */
export function compare(a: Annotation, b: Annotation): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function fail(message: string): never {
  throw new Error(message);
}
