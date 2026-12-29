import { CORNER } from "../core/balloon";
import { COLORS } from "../core/colors";

export const STYLES = `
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
