/** 画面幅が指摘したときと大きく違うなら、元の幅を伝える文を返す（F-28） */
export function describeWidthGap(recorded: number, current: number): string | null {
  if (Math.abs(recorded - current) <= Math.max(recorded, current) * 0.25) return null;
  const name = recorded < 600 ? "スマホ幅" : recorded < 1024 ? "タブレット幅" : "PC幅";
  return `${name}（${recorded}px）での指摘`;
}
