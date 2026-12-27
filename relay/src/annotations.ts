import { parseConfig } from "../../src/core/config";
import { isEqual } from "../../src/core/equal";
import { cleanPage } from "../../src/core/page";
import { parseAnnotation } from "../../src/core/parse";
import type { Changes, Post, Rejection } from "../../src/sync/protocol";
import type { RelayState } from "./state";

/**
 * 1回の変更に、1つの通し番号を付ける。
 * 日時をもとにすると、保存する前に電源が切れても、配り終えた番号をもう一度使うことがない。
 */
const nextRev = (state: RelayState, now: Date) => Math.max(state.rev + 1, now.getTime());

/** 届いた指摘を保存する。直す、消すのは本人だけ（F-06）。受け付けなかったものと理由を返す */
export function postAnnotations(state: RelayState, author: string, post: Post, now: Date): Rejection[] {
  const rev = nextRev(state, now);
  const rejected: Rejection[] = [];
  const attempt = (id: string, change: () => boolean) => {
    try {
      if (change()) state.rev = rev;
    } catch (error) {
      rejected.push({ id, reason: error instanceof Error ? error.message : "受け付けられませんでした。" });
    }
  };
  const findStored = (id: string) => {
    const stored = Object.hasOwn(state.annotations, id) ? state.annotations[id] : undefined;
    if (stored && stored.author !== author) throw new Error("ほかの人の指摘は変えられません。");
    return stored;
  };

  for (const raw of post.annotations) {
    attempt(String(raw?.id), () => {
      const annotation = parseAnnotation(raw, state.config.pageKeys);
      const stored = findStored(annotation.id);
      if (stored) {
        // 送り直されたもの、すでに消したもの、別のPCでもっと新しく直したものは変えない
        if (!stored.annotation || annotation.updatedAt <= stored.annotation.updatedAt) return false;
        annotation.createdAt = stored.annotation.createdAt;
      }
      state.annotations[annotation.id] = { author, rev, annotation };
      return true;
    });
  }
  for (const id of post.deleted) {
    attempt(String(id), () => {
      if (!findStored(id)?.annotation) return false;
      state.annotations[id] = { author, rev, annotation: null };
      return true;
    });
  }
  return rejected;
}

/** since より後に変わった分。since が null なら全部 */
export function changesSince(state: RelayState, since: number | null): Changes {
  const changes: Changes = { relayId: state.id, rev: state.rev, full: since === null, items: [], deleted: [] };
  for (const [id, { author, rev, annotation }] of Object.entries(state.annotations)) {
    if (since !== null && rev <= since) continue;
    if (annotation) changes.items.push({ author, annotation });
    else if (since !== null) changes.deleted.push(id);
  }
  return changes;
}

/** チームの設定を変える。残さないと決めたURLの部分は、保存済みの指摘からも消す */
export function changeConfig(state: RelayState, raw: unknown, now: Date): void {
  state.config = parseConfig(raw);
  const rev = nextRev(state, now);
  for (const stored of Object.values(state.annotations)) {
    if (!stored.annotation) continue;
    const page = cleanPage(stored.annotation.page, state.config.pageKeys);
    if (isEqual(page, stored.annotation.page)) continue;
    stored.annotation.page = page;
    stored.rev = state.rev = rev;
  }
}
