/** 吹き出しを直す・消すのは、指摘した本人だけ（F-06） */
export function canModify(author: string, me: string): boolean {
  return me !== "" && author === me;
}
