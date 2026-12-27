/** 人を見分けるための色。白い文字を重ねても、白い地に置いても読める濃さにそろえる */
export const COLORS = [
  "#b45309",
  "#1d4ed8",
  "#15803d",
  "#7e22ce",
  "#be185d",
  "#0f766e",
  "#4d7c0f",
  "#475569",
  "#0369a1",
  "#a21caf",
] as const;

export const colorOf = (index: number): string => COLORS[index % COLORS.length] ?? COLORS[0];
