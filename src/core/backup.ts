import type { Annotation, DraftFile } from "./types";

export interface BackupFile {
  schemaVersion: 1;
  product: string;
  annotations: (Annotation & { author: string })[];
}

export function buildBackup(file: DraftFile, product: string): BackupFile {
  const annotations = file.annotations
    .map(({ id, kind, comment, ...rest }) => ({ id, author: file.author, kind, comment, ...rest }))
    .sort((a, b) => compare(a.createdAt, b.createdAt) || compare(a.id, b.id));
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
  const name = product.replace(/[^\w.-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "");
  return name ? `bugbark-${name}.json` : "bugbark.json";
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
