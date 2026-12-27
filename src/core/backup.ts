import { type Board, compare, personOf } from "./board";
import { parseAnnotation } from "./parse";
import type { Annotation, Config } from "./types";

export interface BackupFile {
  schemaVersion: 1;
  product: string;
  annotations: (Annotation & { author: string })[];
}

/** 共有済みの指摘を全員分まとめる。下書きと、まだ中継に届いていない変更は入れない */
export function buildBackup(board: Board, { product, pageKeys }: Config): BackupFile {
  const annotations = Object.values(board.shared.items)
    .sort((a, b) => compare(a.annotation, b.annotation))
    .map(({ author, annotation }) => {
      // どのPCで書き出しても、項目の順番までそろえる
      const { id, ...rest } = parseAnnotation(annotation, pageKeys);
      return { id, author: personOf(board, author).name, ...rest };
    });
  return { schemaVersion: 1, product, annotations };
}

/**
 * Gitで差分を見やすい形にする。
 * 指摘が変わらなければ何度書き出しても同じ中身になるよう、書き出した日時は入れない。
 */
export function serializeBackup(backup: BackupFile): string {
  return `${JSON.stringify(backup, null, 2)}\n`;
}

/** 毎回同じ名前にして、前のファイルに上書きしやすくする */
export function backupFileName(product: string): string {
  const name = product.replace(/[^\p{L}\p{N}_.-]+/gu, "-").replace(/^[-.]+|[-.]+$/g, "");
  return name ? `bugbark-${name}.json` : "bugbark.json";
}
