// The page itself: layout, styles and the small script. Pure functions over plain data, so they can be tested
// and rendered to a file without a Worker. Navy and orange,
// rounded cards, large buttons, light and dark following the system unless the person chose one.

import { markOf, type Mark, OURS } from "./labels.ts";
import { DICT, type Dict, type ErrorCode, LANGS, type Lang } from "./i18n.ts";
import { estimate, facts, type Group, type Mode, modeOf, type PrRow } from "./prlist.ts";
import { safeUrl } from "./hosts.ts";
import { reasons, type Score, scoreOf } from "./score.ts";

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export const THEMES = ["auto", "light", "dark"] as const;
/** Light, dark, or (auto) whichever the device uses. */
export type Theme = (typeof THEMES)[number];
/** Drawn as lines in the text's colour: an emoji would come out in colour on many devices. */
const icon = (shapes: string) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${shapes}</svg>`;
const THEME_ICON: Record<Theme, string> = {
  auto: icon('<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor"/>'),
  light: icon('<circle cx="12" cy="12" r="4.5"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/>'),
  dark: icon('<path d="M20.5 14A8.5 8.5 0 1 1 10 3.5a7 7 0 0 0 10.5 10.5z"/>'),
};
export const isTheme = (x: unknown): x is Theme => THEMES.includes(x as Theme);

export type CardRow = { host: string; owner: string; repo: string; number: number; is_pr: number; title: string; url: string; labels: string; kind: string; can_close?: number; created_at?: string; assignees?: string | null };

const CSS = `:root{color-scheme:light dark;--bg:light-dark(#eef3f8,#0b1520);--card:light-dark(#fff,#13263a);--ink:light-dark(#163049,#e4edf6);
--mut:light-dark(#6b7f93,#94a8bc);--line:light-dark(#d6e1ec,#24405c);--navy:light-dark(#163e64,#2b5d8f);--org:light-dark(#e8743b,#f08a55);
--sky:light-dark(#dcebf8,#1c3b5a);--skyink:light-dark(#1f5582,#bcd9f2);--cream:light-dark(#fdf0dc,#3d2f1a);--creamink:light-dark(#9a5b12,#f2c98c);
--grey:light-dark(#edf0f3,#1e2b38);--greyink:light-dark(#5f6f7f,#a9b6c3);--ok:light-dark(#2f7d4f,#6fcf97);--okbg:light-dark(#e7f5ec,#12301f);
--red:light-dark(#c62828,#ff7a7a);--redbg:light-dark(#fdecec,#3a1717);--link:light-dark(#163e64,#a9cdf0)}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 "Hiragino Sans","Hiragino Kaku Gothic ProN","Noto Sans JP","Yu Gothic",system-ui,sans-serif;padding-bottom:88px}
a{color:inherit}button{font:inherit;color:inherit;cursor:pointer;transition:transform .08s,filter .12s}button:active{transform:scale(.96);filter:brightness(.9)}
button:disabled{opacity:.5;cursor:default}:focus-visible{outline:3px solid var(--org);outline-offset:2px}
.wrap{max-width:860px;margin:0 auto;padding:16px}
.head{background:var(--navy);color:#fff;border-radius:22px;padding:20px 22px;display:flex;gap:18px;align-items:center}
.badge{flex:none;width:88px;height:88px;border-radius:50%;background:var(--card);color:var(--link);display:grid;place-content:center;border:4px solid rgba(255,255,255,.85);text-align:center;line-height:1}
.badge b{font-size:34px;font-weight:900;display:block}.badge small{font-size:11px;font-weight:700}
.head h1{margin:0;font-size:clamp(24px,4.4vw,32px);line-height:1.2;font-weight:900}.head p{margin:4px 0 0;opacity:.85;font-size:14px}
.links{display:flex;flex-wrap:wrap;gap:6px 14px;margin-top:8px;font-size:14px}.links a{color:var(--link);font-weight:700}.head .links a{color:#fff;opacity:.9;font-weight:400}
.sec{margin-top:18px;background:var(--card);border:1px solid var(--line);border-radius:22px;padding:18px 20px}
.sec.ready{border:2px solid var(--ok)}.sec.fix{border-inline-start:6px solid var(--red)}
h2{font-size:19px;margin:0 0 6px;font-weight:900;display:flex;gap:8px;align-items:center}
h2 .n{font-size:13px;font-weight:900;padding:1px 10px;border-radius:999px;background:var(--grey);color:var(--greyink)}
.ready h2 .n{background:var(--okbg);color:var(--ok)}.fix h2 .n{background:var(--redbg);color:var(--red)}
ul{list-style:none;margin:0;padding:0}
li{padding:12px 0;border-top:1px solid var(--line);display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 12px;align-items:center}
li:first-child{border-top:0}
.rt{font-weight:700;text-decoration:none;overflow-wrap:anywhere}a.rt:hover{text-decoration:underline}
.rr{font-size:13px;color:var(--mut);font-weight:700}.rf{grid-column:1;color:var(--mut);font-size:13px}
.tag{font-size:12px;font-weight:900;color:var(--org);margin-inline-end:6px}
.acts{grid-column:2;grid-row:1/span 3;display:flex;flex-wrap:wrap;gap:6px;justify-content:flex-end;max-width:240px}
.acts button{min-height:44px;border:0;border-radius:12px;padding:0 14px;font-weight:900;font-size:14px}
.b-merge{background:var(--org);color:#fff;min-width:96px}.b-hold{background:var(--cream);color:var(--creamink)}.b-wait{background:var(--grey);color:var(--greyink)}
.empty{color:var(--mut);margin:6px 0 0}
.foot{margin-top:28px;font-size:13px;color:var(--mut)}
.toast{position:fixed;left:50%;bottom:calc(16px + env(safe-area-inset-bottom));transform:translateX(-50%);width:max-content;max-width:min(560px,calc(100% - 24px));padding:12px 18px;border-radius:14px;background:var(--navy);color:#fff;font-weight:700;box-shadow:0 6px 24px rgba(0,0,0,.25)}
.toast.bad{background:var(--red)}.toast:empty{display:none}
dialog{border:0;border-radius:22px;padding:22px;background:var(--card);color:var(--ink);max-width:min(420px,calc(100% - 32px));box-shadow:0 12px 40px rgba(0,0,0,.3)}
dialog::backdrop{background:rgba(5,15,25,.55)}dialog p{margin:0 0 6px;font-weight:700}dialog small{color:var(--mut)}
.dacts{display:flex;gap:8px;justify-content:flex-end;margin-top:16px}.dacts button{min-height:48px;border-radius:14px;padding:0 18px;font-weight:900;border:2px solid var(--line);background:var(--card)}
.dacts .b-merge{border-color:var(--org);background:var(--org);color:#fff}.dacts .b-del{border-color:var(--red);color:var(--red)}
.land{text-align:center;padding:40px 20px}
.ai .lead{font-weight:800}.ai .app{display:flex;flex-direction:column;gap:2px;margin:16px 0}.ai .app b{font-size:20px}.ai .app small,.conns small{color:var(--mut)}
.ai .can{text-align:left;max-width:520px;margin:0 auto;padding-left:20px;line-height:1.7}.ai .dacts{justify-content:center}
.addr{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px;overflow-x:auto;user-select:all}
.conns{list-style:none;padding:0;margin:8px 0 0}.conns li{display:flex;flex-wrap:wrap;align-items:center;gap:4px 12px;padding:10px 0;border-bottom:1px solid var(--line)}
.conns li small{flex:1 1 200px}.conns button{min-height:40px;border-radius:12px;padding:0 14px;font-weight:800;border:2px solid var(--line);background:var(--card);color:var(--ink)}.land h1{font-size:40px;margin:0;font-weight:900;color:var(--link)}
.cta{display:inline-flex;align-items:center;min-height:52px;margin-top:18px;padding:0 24px;border-radius:14px;background:var(--org);color:#fff;font-weight:900;text-decoration:none;font-size:17px}
.start p{margin:6px 0 0}.start .cta{margin:14px 0 8px}
.hmain{flex:1;min-width:0}.sync{margin-top:8px;min-height:40px;border:1px solid rgba(255,255,255,.45);border-radius:999px;background:transparent;color:#fff;padding:0 16px;font-weight:700;font-size:14px}
.acct{position:relative;align-self:flex-start}.acct summary{list-style:none;cursor:pointer;display:flex;align-items:center;gap:8px;padding:4px 10px 4px 4px;border-radius:999px;background:rgba(255,255,255,.12)}
.acct summary::-webkit-details-marker{display:none}.acct summary:focus-visible{outline:2px solid var(--org);outline-offset:2px}
.acct img,.acct .ph{width:36px;height:36px;border-radius:50%;display:block}.acct .ph{background:var(--org);color:#fff;font-weight:900;display:grid;place-items:center}
.acct .who{font-size:14px;font-weight:700;max-width:12em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.acct .menu{position:absolute;right:0;top:calc(100% + 8px);z-index:10;min-width:220px;background:var(--card);color:var(--ink);border:1px solid var(--line);border-radius:16px;padding:12px;box-shadow:0 8px 24px rgba(0,0,0,.18);display:flex;flex-direction:column;gap:4px}
.acct .menu a{color:var(--link);font-weight:700;padding:8px 10px;border-radius:10px;text-decoration:none}.acct .menu a:hover{background:var(--line)}
.acct .as{margin:0 0 6px;padding:0 10px 8px;border-bottom:1px solid var(--line);font-size:13px;opacity:.8;display:flex;flex-direction:column}.acct .as b{font-size:15px;opacity:1}
.ic{width:18px;height:18px;margin-inline-end:6px;vertical-align:-3px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.acct .ml{margin:6px 10px 0;font-size:12px;opacity:.7}.acct .langs{display:flex;gap:4px;flex-wrap:wrap;padding:0 4px}.acct .langs [aria-current]{padding:8px 10px;font-weight:700;border-radius:10px;background:var(--line)}
.acct .out{border-top:1px solid var(--line);border-radius:0 0 10px 10px;margin-top:6px;color:var(--red)!important}
.b-diff,.b-body,.b-ask,.b-move{background:transparent;color:var(--skyink)}
.diff{grid-column:1/-1;margin-top:6px;font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;max-height:70vh;overflow:auto;border:1px solid var(--line);border-radius:12px}
.diff .df{border-top:1px solid var(--line)}.diff .df:first-child{border-top:0}
.diff .dh{position:sticky;top:0;background:var(--card);padding:6px 10px;font-weight:700;display:flex;gap:8px;flex-wrap:wrap;border-bottom:1px solid var(--line)}
.diff .dh .a{color:var(--ok)}.diff .dh .d{color:var(--red)}.diff .dh .st{opacity:.7;font-weight:400}
.diff pre{margin:0;padding:4px 0;white-space:pre;overflow-x:auto}.diff pre span{display:block;padding:0 10px;min-width:max-content}
.diff .ad{background:light-dark(#e6ffec,#12361f)}.diff .dl{background:light-dark(#ffebe9,#3d1418)}.diff .hk{color:var(--mut);background:light-dark(#f1f6fb,#10202f)}
.diff .nt{padding:6px 10px;color:var(--mut);font-family:inherit}
.body{grid-column:1/-1;margin-top:6px;max-height:70vh;overflow:auto;border:1px solid var(--line);border-radius:12px;font-size:14px}
.body .tx{padding:10px 14px;white-space:pre-wrap;overflow-wrap:anywhere}.body .nt{margin:0;padding:10px 14px;color:var(--mut)}
.filters{margin-top:18px;display:flex;flex-direction:column;gap:8px}
.chips{display:flex;flex-wrap:wrap;gap:6px}.chip{min-height:40px;border-radius:999px;border:1px solid var(--line);background:var(--card);color:var(--ink);padding:0 14px;font-weight:700}
.chip span{color:var(--mut);font-weight:400}.chip[aria-pressed=true]{background:var(--navy);border-color:var(--navy);color:#fff}.chip[aria-pressed=true] span{color:#fff;opacity:.85}
.frow{display:flex;flex-wrap:wrap;gap:8px}.frow input,.frow select{min-height:44px;border-radius:12px;border:1px solid var(--line);background:var(--card);color:var(--ink);padding:0 12px;font:inherit}.frow input{flex:1 1 220px}
.nomatch{margin:0;color:var(--mut)}li[hidden],.sec[hidden]{display:none}
.mode{display:grid;grid-template-columns:1fr 1fr;gap:6px;background:var(--card);border:1px solid var(--line);border-radius:999px;padding:6px;margin-top:14px}
.mode button{min-height:52px;border:0;border-radius:999px;background:transparent;font-weight:900;color:var(--mut);line-height:1.3;padding:4px 10px}
.mode small{display:block;font-size:11px;font-weight:700}.mode button[aria-pressed=true]{background:var(--org);color:#fff}
.segs{margin-top:14px;display:flex;gap:6px;background:var(--card);border:1px solid var(--line);border-radius:999px;padding:5px;width:max-content;max-width:100%}
.seg{min-height:40px;border:0;border-radius:999px;background:transparent;color:var(--mut);font-weight:700;padding:0 16px}.seg span{font-weight:400}
.seg[aria-pressed=true]{background:var(--navy);color:#fff}
li[data-w=work] .to-work,li[data-w=judge] .to-judge,li[data-w=judge] .est{display:none}.est{color:var(--skyink);margin-inline-start:8px}
.pages{display:flex;gap:6px;margin-top:14px;border-bottom:2px solid var(--line)}.pages button{min-height:48px;border:0;background:transparent;color:var(--mut);font-weight:900;padding:0 18px;border-bottom:4px solid transparent;margin-bottom:-2px}.pages button[aria-pressed=true]{color:var(--ink);border-color:var(--org)}
.urg{margin-top:14px;background:var(--redbg);border:2px solid var(--red);border-radius:22px;padding:14px 20px}.urg[hidden]{display:none}.urg h2{color:var(--red)}.urg h2 .n{background:var(--red);color:#fff}.urg li{padding:0;border-color:var(--red)}.urg .rp:hover b{text-decoration:underline}.urg .more{border-color:var(--red);color:var(--red)}
.page[hidden]{display:none}.nums{display:grid;grid-template-columns:repeat(auto-fit,minmax(116px,1fr));gap:10px;margin:0}.nums div{background:var(--bg);border-radius:16px;padding:12px 14px;display:flex;flex-direction:column-reverse;justify-content:flex-end}.nums dt{font-size:13px;color:var(--mut);font-weight:700}.nums dd{margin:0;font-size:30px;font-weight:900;line-height:1.2}
.nums button{border:2px solid transparent;background:var(--bg);color:var(--ink);border-radius:16px;padding:10px 12px;text-align:start;display:flex;flex-direction:column}.nums button b{font-size:30px;font-weight:900;line-height:1.2}.nums button span{font-size:13px;color:var(--mut);font-weight:700}.nums button:hover{border-color:var(--line)}.nums button[aria-pressed=true]{border-color:var(--org)}
#ov h2{margin-top:20px;scroll-margin-top:12px}#ov .frow{margin-bottom:8px}#ov .frow select{max-width:100%}#ovl li{padding:0}#ovl .rp:hover b{text-decoration:underline}
.rp{width:100%;min-height:56px;border:0;background:transparent;text-align:start;padding:8px 2px;grid-column:1/-1}.rp b{display:block;overflow-wrap:anywhere}.rp small{color:var(--mut)}
#pg-repos li{grid-template-columns:minmax(0,1fr) auto;padding:4px 0}#pg-repos .rp{grid-column:1}.b-hide{min-height:44px;border:2px solid var(--line);border-radius:12px;background:transparent;font-weight:900;padding:0 14px}.hidr{margin-top:20px}.pages small{margin-inline-start:6px;font-weight:700;font-size:12px}
li[data-m=hold] .b-hold,li[data-m=wait] .b-wait,li[data-m=todo] .b-todo{display:none}
.tag.tu,.tag.ty{color:#fff;padding:1px 8px;border-radius:8px}.tag.tu{background:var(--org)}.tag.ty{background:var(--navy)}
.more{width:100%;min-height:48px;margin-top:8px;border:2px solid var(--line);border-radius:14px;background:transparent;font-weight:900}.more[hidden]{display:none}
.b-done{background:var(--sky);color:var(--skyink)}.b-skip{background:var(--grey);color:var(--greyink)}
.toast button,.toast a{margin-inline-start:12px;border:0;background:transparent;color:inherit;font-weight:900;text-decoration:underline;min-height:32px}.toast a{white-space:nowrap}
.view{margin-top:14px;display:flex;align-items:center;gap:12px;flex-wrap:wrap}.view .segs{margin:0}.view #left{color:var(--mut);font-weight:700}
.why{display:none}.one .why{display:flex;flex-wrap:wrap;gap:6px;grid-column:1/-1}.why span{background:var(--sky);color:var(--skyink);padding:2px 10px;border-radius:8px;font-size:13px;font-weight:700}
.one li[data-k]{grid-template-columns:minmax(0,1fr);gap:8px;border-top:0}.one .rt{font-size:clamp(20px,3.4vw,25px);line-height:1.4}
.one li[data-k] .acts{grid-column:1;grid-row:auto;max-width:none;justify-content:flex-start;margin-top:6px}.one .acts button{min-height:52px;flex:1 1 auto}
.news{position:sticky;top:8px;z-index:5}.news span{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:0 0 14px;padding:8px 8px 8px 16px;border-radius:14px;background:var(--navy);color:#fff;font-weight:700;box-shadow:0 4px 16px #0004}.news span[hidden]{display:none}
.news button{min-height:44px;border:0;border-radius:10px;padding:0 16px;background:var(--org);color:#fff;font-weight:900}
.pvw{margin:0 0 14px;padding:10px 14px;border-radius:12px;background:var(--sky);color:var(--skyink);font-weight:700}
.up{margin-top:14px}.up[hidden]{display:none}.later{width:100%;min-height:52px;border-radius:14px;border:2px solid var(--line);background:var(--card);font-weight:900}
.up h2{margin:18px 0 6px;font-size:16px}.up li{display:block;padding:0}.up li button{width:100%;min-height:48px;border:0;background:transparent;text-align:start;padding:8px 2px;overflow-wrap:anywhere}.up li small{display:block;color:var(--mut)}
@media (max-width:560px){.acct .who{display:none}li{grid-template-columns:1fr}.acts{grid-column:1;grid-row:auto;justify-content:flex-start;max-width:none}.head{padding:16px}.badge{width:72px;height:72px}.badge b{font-size:28px}}`;

type Kind = Group | "other" | "hold" | "wait";
/** What the numbers count, in the order shown. A held or waiting card counts there, not under its kind. */
const kindNames = (t: Dict): Record<Kind, string> => ({ ready: t.groupReady, fix: t.groupFix, waiting: t.groupWaiting, other: t.others, hold: t.hold, wait: t.wait });

/** Strings the script needs, as a JSON block (not executed, so the page keeps script-src 'self'). */
function scriptStrings(t: Dict): string {
  const s = { show: t.showChanges, hide: t.hideChanges, showBody: t.showBody, hideBody: t.hideBody, noBody: t.noBody, bodyCut: t.bodyCut, loading: t.loading, noPatch: t.noPatch, cut: t.patchCut, more: t.moreFiles("\u0001", "\u0002"), moreU: t.moreFilesUnknown("\u0001"), from: t.renamedFrom, cancel: t.cancel, merge: t.merge, note: t.confirmMergeNote, ask: t.confirmMerge("\u0000"), askDone: t.confirmClose("\u0000"), askSkip: t.confirmSkip("\u0000"), closeDone: t.closeDone, closeSkip: t.closeSkip, closedDone: t.closedDone, closedSkip: t.closedSkip, closeNote: t.confirmCloseNote, merged: t.doneMerge, errors: t.errors, openGh: t.openOnGitHub, fileStatus: t.fileStatus, hide1: t.hide, hideName: t.hideName("\u0001"), didHide: t.didHide, didShow: t.didShow, hideFailed: t.hideFailed, modes: { judge: t.modeJudge, work: t.modeWork }, gone: t.gone, hold: t.doneHold, wait: t.doneWait, todo: t.doneTodo, undo: t.undo, failed: t.failed, left: t.left("\u0001"), movedWork: t.movedWork, movedJudge: t.movedJudge, groups: kindNames(t), syncNow: t.syncNow, syncing: t.syncing, synced: t.synced, syncedPart: t.syncedPart, syncSoon: t.syncSoon, syncFailed: t.syncFailed, more50: t.showMore("\u0001"), askAi: t.askAi, askHead: t.askHead, askNote: t.askNote, askPr: t.askPr, askIssue: t.askIssue, copied: t.copied, copyFailed: t.copyFailed, noMatch: t.noMatch, allDone: t.allDone };
  return JSON.stringify(s).replace(/</g, "\\u003c");
}

function langLinks(lang: Lang): string {
  return LANGS.filter((l) => l !== lang).map((l) => `<a href="/lang?to=${l}" lang="${l}">${esc(DICT[l].langName)}</a>`).join("");
}

/** Links that leave sente open in a new tab, without telling the new page where it came from. */
const EXT = `target="_blank" rel="noopener noreferrer"`;

/** The account menu at the top right: picture and name, and inside it the language, the colours and signing out. A plain
 *  <details>, so it opens without the script; the script only closes it on a click elsewhere or Escape. */
function accountMenu(lang: Lang, login: string, uid: number, theme: Theme): string {
  const t = DICT[lang];
  const pic = Number.isSafeInteger(uid) && uid > 0 ? `https://avatars.githubusercontent.com/u/${uid}?s=80` : "";
  const img = pic ? `<img src="${pic}" alt="" width="36" height="36">` : `<span class="ph">${esc(login.slice(0, 1).toUpperCase())}</span>`;
  const langs = LANGS.map((l) => l === lang
    ? `<span class="cur" lang="${l}" aria-current="true">${esc(DICT[l].langName)}</span>`
    : `<a href="/lang?to=${l}" lang="${l}">${esc(DICT[l].langName)}</a>`).join("");
  // Plain links too: the script changes the colours in place, and without it the page is loaded again.
  const themes = THEMES.map((x) => `<a href="/theme?to=${x}" data-theme-to="${x}"${x === theme ? ' aria-current="true"' : ""}>${THEME_ICON[x]}${esc(t.themes[x])}</a>`).join("");
  return `<details class="acct"><summary aria-label="${esc(t.account)}">${img}<span class="who">${esc(login)}</span></summary>` +
    `<div class="menu"><p class="as">${esc(t.signedInAs)}<b>${esc(login)}</b></p>` +
    `<a href="https://github.com/${encodeURIComponent(login)}" ${EXT}>${esc(t.githubProfile)}</a>` +
    `<p class="ml">${esc(t.language)}</p><div class="langs">${langs}</div>` +
    `<p class="ml">${esc(t.theme)}</p><div class="langs">${themes}</div>` +
    `<a href="/connections">${esc(t.ai.menu)}</a>` +
    `<a href="/account/delete">${esc(t.del.menu)}</a>` +
    `<a class="out" href="/auth/logout">${esc(t.signOut)}</a></div></details>`;
}

/** The line at the top of a preview, so nobody takes its made-up cards for their own. */
export const previewNote = (lang: Lang): string => `<p class="pvw">${esc(DICT[lang].previewNote)}</p>`;

/** The whole document around a body. */
export function layout(lang: Lang, body: string, sourceUrl: string, theme: Theme = "auto"): string {
  const t = DICT[lang];
  return `<!doctype html><html lang="${lang}"${theme === "auto" ? "" : ` data-theme="${theme}"`}><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<title>sente</title><style>${CSS}</style><body><div class="wrap">${body}` +
    // AGPL-3.0 section 13: users interacting over a network get a way to the source.
    `<p class="foot"><a href="${esc(sourceUrl)}" ${EXT}>${esc(t.source)}</a> (AGPL-3.0)</p></div></body></html>`;
}

export function landing(lang: Lang): string {
  const t = DICT[lang];
  return `<div class="land"><h1>sente</h1><p>${esc(t.tagline)}</p><a class="cta" href="/auth/login">${esc(t.signIn)}</a>` +
    `<p class="links" style="justify-content:center">${langLinks(lang)}</p></div>`;
}

/** Asks before deleting: what goes, what stays, and the button that does it. */
export function deletePage(lang: Lang, login: string, formKey: string): string {
  const t = DICT[lang], d = t.del;
  return `<div class="land ai"><h1>sente</h1><p class="lead">${esc(d.title)}</p><p class="app"><small>${esc(t.signedInAs)}</small><b>${esc(login)}</b></p>` +
    `<p><b>${esc(d.goes)}</b></p><ul class="can"><li>${esc(d.cards)}</li><li>${esc(d.history)}</li><li>${esc(d.ais)}</li></ul><p>${esc(d.github)}</p><p>${esc(d.noUndo)}</p>` +
    `<form method="post" action="/account/delete"><input type="hidden" name="form" value="${esc(formKey)}"><div class="dacts"><button type="submit" class="b-del">${esc(d.confirm)}</button></div></form>` +
    `<p class="links" style="justify-content:center"><a href="/">${esc(t.backHome)}</a></p></div>`;
}

/** After the deletion: how to take the App off GitHub too, and what signing in again does. */
export function deletedPage(lang: Lang): string {
  const t = DICT[lang], d = t.del;
  return `<div class="land"><h1>sente</h1><p><b>${esc(d.done)}</b></p><p>${esc(d.removeApp)}</p><a class="cta" href="https://github.com/settings/installations" ${EXT}>${esc(d.removeLink)}</a>` +
    `<p>${esc(d.orgApp)}</p><p>${esc(d.again)}</p><p class="links" style="justify-content:center"><a href="/auth/login">${esc(t.signIn)}</a></p></div>`;
}

export function signInAgain(lang: Lang): string {
  const t = DICT[lang];
  return `<div class="land"><h1>sente</h1><p>${esc(t.signInAgain)}</p><a class="cta" href="/auth/login">${esc(t.signInAgainLink)}</a></div>`;
}

/** A whole page for something that could not be done, with the way on: back to the cards, or signing in again. */
export function errorPage(lang: Lang, code: ErrorCode, signIn = false): string {
  const t = DICT[lang];
  return `<div class="land"><h1>sente</h1><p>${esc(t.errors[code])}</p><a class="cta" href="${signIn ? "/auth/login" : "/"}">${esc(signIn ? t.tryAgain : t.backHome)}</a></div>`;
}

// All three are drawn; the one matching the card's own sorting is hidden by CSS, so a card can move between them.
const sortButtons = (t: Dict) => `<button class="b-hold" data-m="hold">${esc(t.hold)}</button><button class="b-wait" data-m="wait">${esc(t.wait)}</button>` +
  `<button class="b-todo" data-m="todo">${esc(t.backToTodo)}</button>`;
/** Both are drawn; the one for the tab the card is already in is hidden by CSS. */
const modeButtons = (t: Dict) => `<button class="b-move to-work" data-to="work">${esc(t.moveWork)}</button><button class="b-move to-judge" data-to="judge">${esc(t.moveJudge)}</button>`;
/** Done and Won't do on an issue where the person has write access or more (not triage). Each asks first in the page's dialog. */
const closeButtons = (c: CardRow, t: Dict) => !c.is_pr && c.can_close
  ? `<button class="b-done" data-m="close" data-r="completed" data-t="${esc(`${c.repo} #${c.number}`)}">${esc(t.closeDone)}</button>` +
    `<button class="b-skip" data-m="close" data-r="not_planned" data-t="${esc(`${c.repo} #${c.number}`)}">${esc(t.closeSkip)}</button>`
  : "";

/** The card's sorting from its labels; anything unreadable counts as not yet sorted. */
function markFrom(labels: string): Mark {
  try { const v = JSON.parse(labels); return Array.isArray(v) ? markOf(v.map(String)) : "todo"; } catch { return "todo"; }
}
/** The labels as a list, with their case kept; none when they can't be read. */
function labelsOf(json: string): string[] {
  try { const v = JSON.parse(json); return Array.isArray(v) ? v.map(String) : []; } catch { return []; }
}
const keyOf = (r: { host: string; owner: string; repo: string; number: number }) => `${r.host}:${r.owner}/${r.repo}#${r.number}`;
const link = (host: string, url: string, title: string) => { const u = safeUrl(host, url); return u ? `<a class="rt" href="${esc(u)}" ${EXT}>${esc(title)}</a>` : `<span class="rt">${esc(title)}</span>`; };

/** A JSON list of strings, or none when it can't be read. */
function list(json: string | null | undefined): string[] {
  try { const v = JSON.parse(json || "[]"); return Array.isArray(v) ? v.map((x) => String(x).toLowerCase()) : []; } catch { return []; }
}
type Turn = { urgent: boolean; mine: boolean };
/** Urgent: carries one of the urgent labels. Mine: assigned to the signed-in person, or a PR they are asked to review. */
function turnOf(x: { labels: string; assignees?: string | null; reviewers?: string | null }, login: string, urgent: string[]): Turn {
  const me = login.toLowerCase();
  return {
    urgent: urgent.length > 0 && list(x.labels).some((l) => urgent.includes(l)),
    mine: list(x.assignees).includes(me) || list(x.reviewers).includes(me),
  };
}
/** Urgent cards first, then the person's own, keeping the order within each. */
function turnFirst<T>(xs: T[], turn: (x: T) => Turn): T[] {
  const rank = (x: T) => { const t = turn(x); return t.urgent ? 0 : t.mine ? 1 : 2; };
  return xs.map((x, i) => [x, i] as const).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([x]) => x);
}
const turnTags = (u: Turn, t: Dict) => (u.urgent ? `<span class="tag tu">${esc(t.urgentTag)}</span>` : "") + (u.mine ? `<span class="tag ty">${esc(t.mineTag)}</span>` : "");
const turnData = (u: Turn) => ` data-u="${u.urgent ? 1 : 0}" data-y="${u.mine ? 1 : 0}"`;

/** Lower-case words a card can be found by: repo, number, title and labels. */
function findText(repo: string, number: number, title: string, labels: string): string {
  let ls: string[] = [];
  try { const v = JSON.parse(labels); if (Array.isArray(v)) ls = v.map(String); } catch { /* no labels */ }
  return `${repo} #${number} ${title} ${ls.join(" ")}`.toLowerCase();
}

/** A short mark of everything else a card shows, so the script can tell whether the card on screen is still right.
 *  sente's own labels are left out (data-m and data-w hold what they say), and so is anything that changes only with time. */
function version(x: { title: string; labels: string; assignees?: string | null }, more: unknown[]): string {
  const s = JSON.stringify([x.title, labelsOf(x.labels).filter((l) => !OURS.includes(l)).sort(), x.assignees || "[]", ...more]);
  let h = 7;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

/** Copies words to hand to an AI. Which words fit depends on the card; the script adds its title, number and link. */
const askButton = (what: keyof Dict["askAi"], t: Dict) => `<button class="b-ask" data-ask="${what}">${esc(t.askCopy)}</button>`;

/** Opens the description under the card; the script asks for it only then. */
const bodyButton = (t: Dict) => `<button class="b-body" data-body aria-expanded="false">${esc(t.showBody)}</button>`;
const BODY_BOX = `<div class="body" hidden></div>`;

/** The reasons a card comes early; shown only when cards are gone through one by one. */
const why = (s: Score, t: Dict) => { const w = reasons(s, t); return w.length ? `<span class="why">${w.map((x) => `<span>${esc(x)}</span>`).join("")}</span>` : ""; };

function prItem(r: PrRow, group: Group, t: Dict, u: Turn, now: number): string {
  const sc = scoreOf({ isPr: true, labels: labelsOf(r.labels), group, ...u, lines: (r.additions ?? 0) + (r.deletions ?? 0), createdAt: r.created_at, now });
  const mins = estimate(r);
  // Merge only where GitHub lets this person write, and only for a PR in the ready group. The button carries the
  // commit it was shown for; the server refuses if the PR has moved on since.
  const merge = group === "ready" && r.can_merge && r.head_sha
    ? `<button class="b-merge" data-m="merge" data-sha="${esc(r.head_sha)}" data-t="${esc(`${r.repo} #${r.number}`)}">${esc(t.merge)}</button>` : "";
  return `<li data-k="${esc(keyOf(r))}" data-f="${group}" data-m="${markFrom(r.labels)}" data-w="${modeOf(true, labelsOf(r.labels), group)}" data-pr="1" data-repo="${esc(`${r.owner}/${r.repo}`)}"${turnData(u)} data-p="${sc.points}" data-s="${esc(findText(r.repo, r.number, r.title, r.labels))}" data-v="${version(r, [r.can_merge, r.head_sha, r.merge_state, r.checks, r.review, r.review_comments, r.additions, r.deletions, r.changed_files, r.reviewers || "[]"])}">` +
    `<span class="rr">${turnTags(u, t)}${esc(r.repo)} #${r.number}${mins === null ? "" : `<span class="est">${esc(t.est(mins))}</span>`}</span>${link(r.host, r.url, r.title)}` +
    `<span class="rf">${facts(r, t).map(esc).join(" · ")}</span>${why(sc, t)}<span class="acts">${merge}${bodyButton(t)}<button class="b-diff" data-diff aria-expanded="false">${esc(t.showChanges)}</button>${askButton(group, t)}${modeButtons(t)}${sortButtons(t)}</span>` +
    `${BODY_BOX}<div class="diff" hidden></div></li>`;
}

function cardItem(c: CardRow, t: Dict, u: Turn, now: number): string {
  const sc = scoreOf({ isPr: !!c.is_pr, labels: labelsOf(c.labels), ...u, createdAt: c.created_at, now });
  return `<li data-k="${esc(keyOf(c))}" data-f="other" data-m="${markFrom(c.labels)}" data-w="${modeOf(!!c.is_pr, labelsOf(c.labels))}" data-pr="${c.is_pr ? 1 : 0}" data-repo="${esc(`${c.owner}/${c.repo}`)}"${turnData(u)} data-p="${sc.points}" data-s="${esc(findText(c.repo, c.number, c.title, c.labels))}" data-v="${version(c, [c.kind, c.can_close])}"><span class="rr">${turnTags(u, t)}<span class="tag">${esc(t.kind[c.kind] ?? c.kind)}</span>${esc(c.repo)} #${c.number}</span>` +
    `${link(c.host, c.url, c.title)}${why(sc, t)}<span class="acts">${closeButtons(c, t)}${bodyButton(t)}${askButton(c.kind === "decision" || c.kind === "human" ? c.kind : "issue", t)}${modeButtons(t)}${sortButtons(t)}</span>${BODY_BOX}</li>`;
}

/** Why there are no cards yet: the App is not installed, it is but shows this person no repo, or the first read is under way. */
export type Start = "install" | "repos" | "loading";

/** What to do next, in place of the cards, for someone who has none yet. */
function startCard(t: Dict, start: Start, url: string | null): string {
  const w = t.start, box = (title: string, rest: string) => `<section class="sec start"><h2>${esc(title)}</h2>${rest}</section>`;
  if (start === "loading") return box(w.loadingTitle, `<p>${esc(w.loadingNote)}</p>`);
  const [title, note, go] = start === "install" ? [w.installTitle, w.installNote, w.installLink] : [w.reposTitle, w.reposNote, w.reposLink];
  return box(title, `<p>${esc(note)}</p>${url ? `<a class="cta" href="${esc(url)}" ${EXT}>${esc(go)}</a>` : ""}` +
    `<p>${esc(w.then)}</p><p class="links"><a href="/auth/login">${esc(t.signInAgainLink)}</a></p>`);
}

export type HomeData = { start?: Start | null; installUrl?: string | null; login: string; uid: number; urgent?: string[]; now?: number; rev?: number | null; week?: number; hidden?: string[]; theme?: Theme; groups: Record<Group, PrRow[]>; cards: CardRow[] };

/** The signed-in page: ready PRs first and largest, then the PRs that need something, then the other cards. */
export function homeBody(lang: Lang, all0: HomeData): string {
  // Repos the person hid: their cards are left out before anything is counted, except the urgent ones.
  const hidden = all0.hidden ?? [], off = new Map(hidden.map((r) => [r, 0]));
  const see = (x: PrRow | CardRow) => {
    const r = `${x.owner}/${x.repo}`, n = off.get(r);
    if (n === undefined) return true;
    off.set(r, n + 1);
    return turnOf(x, all0.login, all0.urgent ?? []).urgent;
  };
  const g0 = all0.groups;
  const d: HomeData = hidden.length ? { ...all0, groups: { ready: g0.ready.filter(see), fix: g0.fix.filter(see), waiting: g0.waiting.filter(see) }, cards: all0.cards.filter(see) } : all0;
  const t = DICT[lang];
  const titles: Record<Group, string> = { ready: t.groupReady, fix: t.groupFix, waiting: t.groupWaiting };
  const urg = d.urgent ?? [], now = d.now ?? Date.now();
  const tu = (x: { labels: string; assignees?: string | null; reviewers?: string | null }) => turnOf(x, d.login, urg);
  const prCount = d.groups.ready.length + d.groups.fix.length + d.groups.waiting.length;
  // Before the first read there is nothing to count, and without a repo there is nothing to update.
  const badge = d.start ? "" : `<div class="badge"><b id="readyn">${d.groups.ready.filter((r) => markFrom(r.labels) === "todo").length}</b><small>${esc(t.readyBadge)}</small></div>`;
  const summary = d.start ? "" : `<p>${esc(t.summary(prCount, d.cards.length))}</p>`;
  const sync = d.start && d.start !== "loading" ? "" : `<button type="button" class="sync" id="sync">${esc(t.syncNow)}</button>`;
  const head = `<header class="head">${badge}` +
    `<div class="hmain"><h1>${esc(t.today)}</h1>${summary}${sync}</div>${accountMenu(lang, d.login, d.uid, d.theme ?? "auto")}</header>`;
  const more = `<button type="button" class="more" data-more hidden></button>`;
  const groups = (["ready", "fix", "waiting"] as Group[]).filter((g) => d.groups[g].length)
    .map((g) => `<section class="sec ${g}"><h2>${esc(titles[g])} <span class="n">${d.groups[g].length}</span></h2>` +
      `<ul>${turnFirst(d.groups[g], tu).map((r) => prItem(r, g, t, tu(r), now)).join("")}</ul>${more}</section>`).join("");
  const repos = [...new Set([...d.groups.ready, ...d.groups.fix, ...d.groups.waiting, ...d.cards].map((x) => `${x.owner}/${x.repo}`))].sort();
  const prSelect = (id: string) => `<select id="${id}" aria-label="${esc(t.filterPrIssue)}"><option value="">${esc(t.bothPrIssue)}</option><option value="1">${esc(t.onlyPr)}</option><option value="0">${esc(t.onlyIssue)}</option></select>`;
  const repoSelect = (id: string) => `<select id="${id}" aria-label="${esc(t.filterRepo)}"><option value="">${esc(t.allRepos)}</option>${repos.map((r) => `<option value="${esc(r)}">${esc(r)}</option>`).join("")}</select>`;
  const chip = (f: string, label: string, n: number) => `<button type="button" class="chip" data-ff="${f}" aria-pressed="${f === ""}">${esc(label)} <span>${n}</span></button>`;
  const total = prCount + d.cards.length;
  const all = [...d.groups.ready, ...d.groups.fix, ...d.groups.waiting, ...d.cards];
  const nUrgent = all.filter((x) => tu(x).urgent).length, nMine = all.filter((x) => tu(x).mine).length;
  const nOf = (m: Mark) => all.filter((x) => markFrom(x.labels) === m).length;
  const seg = (m: Mark, label: string) => `<button type="button" class="seg" data-seg="${m}" aria-pressed="${m === "todo"}">${esc(label)} <span>${nOf(m)}</span></button>`;
  const segs = total ? `<div class="segs" role="group" aria-label="${esc(t.sortedView)}">${seg("todo", t.todoView)}${seg("hold", t.hold)}${seg("wait", t.wait)}</div>` : "";
  // Two tabs above everything else: what only needs a decision, and what needs hands on it.
  const works = [
    ...(["ready", "fix", "waiting"] as Group[]).flatMap((g) => d.groups[g].map((r) => [r, modeOf(true, labelsOf(r.labels), g)] as const)),
    ...d.cards.map((c) => [c, modeOf(!!c.is_pr, labelsOf(c.labels))] as const),
  ].filter(([x]) => markFrom(x.labels) === "todo");
  const tab = (w: Mode, label: string, note: string) => `<button type="button" data-mode="${w}" aria-pressed="${w === "judge"}">${esc(label)} <span>${works.filter(([, m]) => m === w).length}</span><small>${esc(note)}</small></button>`;
  const modes = total ? `<div class="mode" role="group" aria-label="${esc(t.modeView)}">${tab("judge", t.modeJudge, t.modeJudgeNote)}${tab("work", t.modeWork, t.modeWorkNote)}</div>` : "";
  const filters = total ? modes + segs + `<div class="filters" role="search">` +
    `<div class="chips" role="group" aria-label="${esc(t.filterKind)}">${chip("", t.filterAll, total)}` +
    (["ready", "fix", "waiting"] as Group[]).filter((g) => d.groups[g].length).map((g) => chip(g, titles[g], d.groups[g].length)).join("") +
    (d.cards.length ? chip("other", t.others, d.cards.length) : "") +
    (nUrgent ? chip("urgent", t.urgentTag, nUrgent) : "") + (nMine ? chip("mine", t.mineTag, nMine) : "") + `</div>` +
    `<div class="frow"><input type="search" id="fq" placeholder="${esc(t.searchPlaceholder)}" aria-label="${esc(t.searchPlaceholder)}">` +
    `${prSelect("fpr")}${repoSelect("frepo")}</div>` +
    `<p class="nomatch" id="nomatch" hidden>${esc(t.noMatch)}</p></div>` +
    `<div class="view"><div class="segs" role="group" aria-label="${esc(t.viewMode)}"><button type="button" class="seg" data-view="one" aria-pressed="true">${esc(t.viewOne)}</button>` +
    `<button type="button" class="seg" data-view="list" aria-pressed="false">${esc(t.viewList)}</button></div><span id="left"></span></div>` : "";
  // Under the one card: put it off, and the cards that come after it. The script fills the list.
  const up = total ? `<div class="up" id="up" hidden><button type="button" class="later" id="later">${esc(t.later)}</button><div id="upbox"><h2>${esc(t.upNext)}</h2><ul id="upl"></ul></div></div>` : "";
  const prs = groups || `<section class="sec"><p class="empty">${esc(t.noPrs)}</p></section>`;
  const cards = `<section class="sec"><h2>${esc(t.others)} <span class="n">${d.cards.length}</span></h2>` +
    (d.cards.length ? `<ul>${turnFirst(d.cards, tu).map((c) => cardItem(c, t, tu(c), now)).join("")}</ul>${more}` : `<p class="empty">${esc(t.noCards)}</p>`) + `</section>`;
  const dialog = `<dialog id="cf"><p id="cfq"></p><small id="cfnote">${esc(t.confirmMergeNote)}</small><div class="dacts">` +
    `<button id="cfn">${esc(t.cancel)}</button><button id="cfy" class="b-merge">${esc(t.merge)}</button></div></dialog>`;
  // Shown by the script when the cards have changed since this page was drawn. The page is never redrawn by itself.
  const news = d.rev == null ? "" : `<div class="news" id="news" data-rev="${Number(d.rev)}" role="status"><span hidden>${esc(t.news)} <button type="button">${esc(t.newsShow)}</button></span></div>`;
  // Three pages in one: the cards, the numbers and the repos. The script fills the last two from the cards, so they
  // stay right as cards are cleared.
  const pageTab = (p: string, label: string, note = "") => `<button type="button" data-page="${p}" aria-pressed="${p === "do"}">${esc(label)}${note ? `<small>${esc(note)}</small>` : ""}</button>`;
  const pages = total || d.week || hidden.length ? `<div class="pages" role="group" aria-label="${esc(t.pagesView)}">${pageTab("do", t.pageDo)}${pageTab("all", t.pageAll)}${pageTab("repos", t.pageRepos, hidden.length ? t.nHidden(hidden.length) : "")}</div>` : "";
  // Urgent cards still to do, above the tabs, so none is missed while another tab or page is open. The script fills it.
  const urgent = nUrgent ? `<div class="urg" id="urg" role="region" aria-label="${esc(t.urgentTag)}" hidden><h2>${esc(t.urgentTag)} <span class="n"></span></h2><ul id="urgl"></ul><button type="button" class="more" id="urgm" hidden></button></div>` : "";
  const num = (k: Kind) => `<button type="button" data-num="${k}" aria-pressed="false"><b id="n-${k}">0</b><span>${esc(kinds[k])}</span></button>`;
  const kinds = kindNames(t), KINDS = Object.keys(kinds) as Kind[];
  // Every open card, whatever its tab and sorting. The script fills the list; a number above is a filter for it.
  const overview = total ? `<div id="ov"><h2 id="ovh">${esc(t.allOpen)} <span class="n" id="ovn" role="status"></span></h2><div class="frow" role="search">` +
    `<input type="search" id="oq" placeholder="${esc(t.searchPlaceholder)}" aria-label="${esc(t.searchPlaceholder)}">` +
    `<select id="ok" aria-label="${esc(t.filterState)}"><option value="">${esc(t.allStates)}</option>${KINDS.map((k) => `<option value="${k}">${esc(kinds[k])}</option>`).join("")}</select>` +
    `${prSelect("opr")}${repoSelect("orepo")}</div>` +
    `<p class="empty" id="ovx" hidden>${esc(t.noMatch)}</p><ul id="ovl"></ul><button type="button" class="more" id="ovm" hidden></button></div>` : "";
  const numbers = `<div class="page sec" id="pg-all" hidden><h2>${esc(t.numbersNow)}</h2><div class="nums">${KINDS.map(num).join("")}</div>` +
    `<h2 style="margin-top:20px">${esc(t.numbersWeek)}</h2><dl class="nums"><div><dt>${esc(t.clearedWeek)}</dt><dd id="n-week">${d.week ?? 0}</dd></div></dl>${overview}</div>`;
  const repoPage = `<div class="page sec" id="pg-repos" hidden><h2>${esc(t.pageRepos)}</h2><p class="empty">${esc(t.reposNote)}</p><ul id="rpl"></ul>` +
    (hidden.length ? `<h2 class="hidr">${esc(t.hiddenRepos)} <span class="n">${hidden.length}</span></h2><p class="empty">${esc(t.hiddenNote)}</p><ul>` +
      hidden.map((r) => `<li><span class="rp"><b>${esc(r)}</b><small>${esc(t.nCards(off.get(r) ?? 0))}</small></span><button type="button" class="b-hide" data-show="${esc(r)}" aria-label="${esc(t.unhideName(r))}">${esc(t.unhide)}</button></li>`).join("") + `</ul>` : "") + `</div>`;
  return news + head + urgent + pages + `<div class="page" id="pg-do">${d.start ? startCard(t, d.start, d.installUrl ?? null) : filters + prs + cards + up}</div>` + numbers + repoPage + dialog + `<div class="toast" id="toast" role="status" aria-live="polite"></div>` +
    `<script type="application/json" id="strings">${scriptStrings(t)}</script><script src="/app.js"></script>`;
}

// Buttons call /api/mark and /api/merge; the custom header plus SameSite cookies keep other sites from posting.
// While one card is being updated, all of its buttons stay disabled, so two sorts never race. A merge asks first
// in a dialog on the page; results show in a short notice at the bottom.
export const APP_JS = `(()=>{const S=JSON.parse(document.getElementById("strings").textContent);const toast=document.getElementById("toast");let tt;
// Why a request was refused, in the page's language. A reason this page does not know (an answer from elsewhere) gets the general words.
const whyOf=(r,other)=>{const c=r&&r.headers.get("x-sente-error");return c&&Object.hasOwn(S.errors,c)?S.errors[c]:other||S.failed};
const say=(m,bad,undo,href)=>{toast.textContent=m;toast.classList.toggle("bad",!!bad);if(undo){const u=document.createElement("button");u.type="button";u.textContent=S.undo;u.onclick=()=>{toast.textContent="";undo()};toast.append(u)}
if(href){const a=document.createElement("a");a.href=href;a.target="_blank";a.rel="noopener noreferrer";a.textContent=S.openGh;toast.append(a)}
clearTimeout(tt);tt=setTimeout(()=>{toast.textContent=""},href?15000:bad?8000:undo?8000:3000)};
const dlg=document.getElementById("cf");
// q: the question with the item's name in it; yes: the confirm button's words; note: the small print under it.
const ask=(q,yes,note)=>new Promise(res=>{document.getElementById("cfq").textContent=q;document.getElementById("cfy").textContent=yes;document.getElementById("cfnote").textContent=note;
const y=document.getElementById("cfy"),n=document.getElementById("cfn");const done=v=>{y.onclick=n.onclick=dlg.onclose=null;if(dlg.open)dlg.close();res(v)};
y.onclick=()=>done(true);n.onclick=()=>done(false);dlg.onclose=()=>done(false);dlg.showModal();y.focus()});
let ff="",sg="todo",md="judge";try{if(localStorage.getItem("sente.mode")==="work")md="work"}catch(_){}
let vw="one",pin="";try{if(localStorage.getItem("sente.view")==="list")vw="list"}catch(_){}
const STEP=50;let limit=new Map(),listed=""; // how many cards each section shows in a list; back to STEP when the list changes
let acts=0; // requests sent by buttons so far
const putOff=new Set(); // cards put off with Later, in that order; they come after the rest until the page is reloaded
const fq=document.getElementById("fq"),fpr=document.getElementById("fpr"),frepo=document.getElementById("frepo");
const apply=()=>{const q=(fq&&fq.value||"").trim().toLowerCase(),pr=fpr?fpr.value:"",rp=frepo?frepo.value:"";const hits=[];const per={judge:0,work:0};
document.querySelectorAll("li[data-k]").forEach(li=>{const hit=li.dataset.m===sg&&(!pr||li.dataset.pr===pr)&&(!rp||li.dataset.repo===rp)&&(!q||(li.dataset.s||"").includes(q));if(hit)per[li.dataset.w]++;
const ok=hit&&li.dataset.w===md&&(!ff||(ff==="urgent"?li.dataset.u==="1":ff==="mine"?li.dataset.y==="1":li.dataset.f===ff));li.hidden=!ok;if(ok)hits.push(li)});
const any=hits.length;
// One by one: only the first card to do is shown. Held and waiting cards, and search results, are always a list.
const one=vw==="one"&&sg==="todo"&&!q&&any>0;let seq=[];
if(one){const put=[...putOff],rank=li=>li.dataset.k===pin?-1:put.indexOf(li.dataset.k)+1;
seq=hits.sort((a,b)=>rank(a)-rank(b)||b.dataset.p-a.dataset.p);seq.forEach((li,i)=>{li.hidden=i>0})}
const now=[q,pr,rp,ff,sg,md,vw].join("\\n");if(now!==listed){listed=now;limit=new Map()}
const perSec=new Map();hits.forEach(li=>{const s=li.closest("section");if(!perSec.has(s))perSec.set(s,[]);perSec.get(s).push(li)});
document.querySelectorAll("button[data-more]").forEach(b=>{const s=b.closest("section"),l=perSec.get(s)||[],n=limit.get(s)||STEP;b.hidden=one||l.length<=n;if(!one)l.forEach((li,i)=>{li.hidden=i>=n});b.textContent=S.more50.replace("\\u0001",String(l.length-n))});
document.body.classList.toggle("one",one);
const left=document.getElementById("left");if(left)left.textContent=sg==="todo"&&any?S.left.replace("\\u0001",String(any)):"";
const up=document.getElementById("up");if(up){up.hidden=!one||any<2;const ul=document.getElementById("upl");ul.textContent="";
seq.slice(1,6).forEach(li=>{const x=document.createElement("li"),b=document.createElement("button"),s=document.createElement("small");b.type="button";b.dataset.go=li.dataset.k;
b.textContent=li.querySelector(".rt").textContent;s.textContent=li.dataset.k.replace(/^[^/]*\\//,"").replace("#"," #");b.append(s);x.append(b);ul.append(x)})}
const inHits=new Set(hits);
document.querySelectorAll("section.sec").forEach(s=>{const all=[...s.querySelectorAll("li[data-k]")],vis=all.filter(x=>!x.hidden).length;const n=s.querySelector("h2 .n");if(n)n.textContent=all.filter(x=>inHits.has(x)).length;s.hidden=vis===0&&(all.length>0||one)});
// Each tab counts what the search and the two lists find in it, so a card in the other tab is not missed.
document.querySelectorAll("[data-mode]").forEach(b=>{b.querySelector("span").textContent=per[b.dataset.mode]});
const nm=document.getElementById("nomatch");if(nm){nm.hidden=any>0||!document.querySelector("li[data-k]");nm.textContent=sg==="todo"&&!ff&&!pr&&!rp&&!q?S.allDone:S.noMatch}};
// The numbers and the repos, counted from the cards. A held or waiting card counts there, not under its kind.
const kindOf=li=>li.dataset.m==="todo"?li.dataset.f:li.dataset.m;
const KINDS=["ready","fix","waiting","other","hold","wait"];
const tally=()=>{const sum={},by=new Map();document.querySelectorAll("li[data-k]").forEach(li=>{const k=kindOf(li);sum[k]=(sum[k]||0)+1;
const r=by.get(li.dataset.repo)||{n:0};r[k]=(r[k]||0)+1;r.n++;by.set(li.dataset.repo,r)});
KINDS.forEach(k=>{const n=document.getElementById("n-"+k);if(n)n.textContent=sum[k]||0});
const ul=document.getElementById("rpl");if(!ul)return;ul.textContent="";
// A hidden repo has its own list below, even when an urgent card of it is on the page.
const off=new Set([...document.querySelectorAll("[data-show]")].map(b=>b.dataset.show));
[...by].filter(([name])=>!off.has(name)).sort((a,b)=>b[1].n-a[1].n||a[0].localeCompare(b[0])).forEach(([name,r])=>{const li=document.createElement("li"),b=document.createElement("button"),t=document.createElement("b"),s=document.createElement("small");
b.type="button";b.className="rp";b.dataset.rp=name;t.textContent=name;s.textContent=KINDS.filter(k=>r[k]).map(k=>S.groups[k]+" "+r[k]).join(" · ");b.append(t,s);const h=document.createElement("button");h.type="button";h.className="b-hide";h.dataset.hide=name;h.textContent=S.hide1;h.setAttribute("aria-label",S.hideName.replace("\\u0001",()=>name));li.append(b,h);ul.append(li)})};
let pg="do";
// Urgent cards from both tabs, first ones first. Only a few at once, so the page below stays in reach on a phone.
const URG=3;let urgAll=false;
const urgents=()=>{const box=document.getElementById("urg");if(!box)return;const l=[...document.querySelectorAll('li[data-k][data-u="1"][data-m="todo"]')].sort((a,b)=>b.dataset.p-a.dataset.p);
box.hidden=!l.length;box.querySelector(".n").textContent=l.length;const ul=document.getElementById("urgl"),m=document.getElementById("urgm");ul.textContent="";m.hidden=urgAll||l.length<=URG;m.textContent=S.more50.replace("\\u0001",String(l.length-URG));
l.slice(0,urgAll?l.length:URG).forEach(c=>{const li=document.createElement("li"),b=document.createElement("button"),t=document.createElement("b"),s=document.createElement("small");b.type="button";b.className="rp";b.dataset.urg=c.dataset.k;
t.textContent=c.querySelector(".rt").textContent;s.textContent=c.dataset.k.replace(/^[^/]*\\//,"").replace("#"," #")+" · "+S.modes[c.dataset.w];b.append(t,s);li.append(b);ul.append(li)})};
document.addEventListener("click",e=>{if(e.target.closest("#urgm")){urgAll=true;urgents();const b=document.querySelectorAll("#urgl button")[URG];if(b)b.focus();return}
const u=e.target.closest("[data-urg]");if(!u)return;const li=[...document.querySelectorAll("li[data-k]")].find(x=>x.dataset.k===u.dataset.urg);if(li)openCard(li)});
// To the card itself: its tab and sorting, nothing filtered. The tab the person chose stays saved.
const openCard=li=>{
if(fq)fq.value="";if(fpr)fpr.value="";if(frepo)frepo.value="";pin=li.dataset.k;putOff.delete(pin);sg=li.dataset.m;md=li.dataset.w;pg="do";
document.querySelectorAll(".seg[data-seg]").forEach(x=>x.setAttribute("aria-pressed",String(x.dataset.seg===sg)));showPage();showMode();pick("");count();
// In a long list the card may be past the ones shown: open the list as far as the card.
const s=li.closest("section"),all=s.querySelectorAll("li[data-k]").length;for(let n=limit.get(s)||STEP;li.hidden&&n<all;){n+=STEP;limit.set(s,n);apply()}
li.tabIndex=-1;li.focus({preventScroll:true});li.scrollIntoView({block:"center"})};
// The overview's list: every card on the page, from both tabs and every sorting. Its filters are its own.
const oq=document.getElementById("oq"),ok=document.getElementById("ok"),opr=document.getElementById("opr"),orepo=document.getElementById("orepo");let ovLimit=STEP;
const overview=()=>{document.querySelectorAll("[data-num]").forEach(b=>b.setAttribute("aria-pressed",String(!!ok&&ok.value===b.dataset.num)));
const ul=document.getElementById("ovl");if(!ul)return;const q=oq.value.trim().toLowerCase();
const l=[...document.querySelectorAll("li[data-k]")].filter(c=>(!ok.value||kindOf(c)===ok.value)&&(!opr.value||c.dataset.pr===opr.value)&&(!orepo.value||c.dataset.repo===orepo.value)&&(!q||c.dataset.s.includes(q))).sort((a,b)=>b.dataset.p-a.dataset.p);
document.getElementById("ovn").textContent=l.length;document.getElementById("ovx").hidden=l.length>0;const m=document.getElementById("ovm");m.hidden=l.length<=ovLimit;m.textContent=S.more50.replace("\\u0001",String(l.length-ovLimit));
ul.textContent="";l.slice(0,ovLimit).forEach(c=>{const li=document.createElement("li"),b=document.createElement("button"),t=document.createElement("b"),s=document.createElement("small"),k=kindOf(c),own=k==="other"&&c.querySelector(".rr .tag:not(.tu):not(.ty)");b.type="button";b.className="rp";b.dataset.ov=c.dataset.k;
t.textContent=c.querySelector(".rt").textContent;s.textContent=[c.dataset.k.replace(/^[^/]*\\//,"").replace("#"," #"),own?own.textContent:S.groups[k],S.modes[c.dataset.w]].join(" · ");b.append(t,s);li.append(b);ul.append(li)})};
[oq,ok,opr,orepo].forEach(x=>{if(x)x.addEventListener("input",()=>{ovLimit=STEP;overview()})});
document.addEventListener("click",e=>{const n=e.target.closest("[data-num]");
// A number shows just its cards: the other filters are cleared, so the list has as many as the number says. Again takes it off.
if(n&&ok){const on=ok.value!==n.dataset.num;ok.value=on?n.dataset.num:"";oq.value=opr.value=orepo.value="";ovLimit=STEP;overview();if(on)document.getElementById("ovh").scrollIntoView({block:"start"});return}
if(e.target.closest("#ovm")){const at=ovLimit;ovLimit+=STEP;overview();const b=document.querySelectorAll("#ovl button")[at];if(b)b.focus();return}
const o=e.target.closest("[data-ov]");if(!o)return;const li=[...document.querySelectorAll("li[data-k]")].find(x=>x.dataset.k===o.dataset.ov);if(li)openCard(li)});
const showPage=()=>{["do","all","repos"].forEach(p=>{const x=document.getElementById("pg-"+p);if(x)x.hidden=p!==pg});document.querySelectorAll("[data-page]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.page===pg)))};
document.addEventListener("click",e=>{const b=e.target.closest("[data-page]");if(b){pg=b.dataset.page;showPage();return}
const r=e.target.closest("[data-rp]");if(!r)return;
// One repo's cards: only that repo, everything else cleared, on a tab and sorting that has some of them.
const mine=[...document.querySelectorAll("li[data-k]")].filter(li=>li.dataset.repo===r.dataset.rp),has=(m,w)=>mine.some(li=>li.dataset.m===m&&(!w||li.dataset.w===w));
frepo.value=r.dataset.rp;if(fq)fq.value="";if(fpr)fpr.value="";pin="";sg=["todo","hold","wait"].find(m=>has(m))||"todo";if(!has(sg,md))md=md==="judge"?"work":"judge";
document.querySelectorAll(".seg[data-seg]").forEach(x=>x.setAttribute("aria-pressed",String(x.dataset.seg===sg)));pg="do";showPage();showMode();pick("");count();window.scrollTo(0,0);toCard()});
const count=()=>{const inMode='[data-w="'+md+'"]',inSeg='li[data-m="'+sg+'"]'+inMode;document.querySelectorAll(".chip[data-ff]").forEach(c=>{const f=c.dataset.ff,n=c.querySelector("span");if(n)n.textContent=document.querySelectorAll(!f?inSeg:f==="urgent"?inSeg+'[data-u="1"]':f==="mine"?inSeg+'[data-y="1"]':inSeg+'[data-f="'+f+'"]').length;
// A kind with nothing in this tab is left out, unless it is the one chosen.
c.hidden=!!f&&f!==ff&&n&&n.textContent==="0"});
document.querySelectorAll(".seg[data-seg]").forEach(b=>{const n=b.querySelector("span");if(n)n.textContent=document.querySelectorAll('li[data-m="'+b.dataset.seg+'"]'+inMode).length});
const r=document.getElementById("readyn");if(r)r.textContent=document.querySelectorAll('section.ready li[data-m="todo"]').length;tally();urgents();overview();apply()};
document.addEventListener("click",e=>{const b=e.target.closest(".seg[data-seg]");if(!b)return;sg=b.dataset.seg;document.querySelectorAll(".seg[data-seg]").forEach(x=>x.setAttribute("aria-pressed",String(x===b)));count()});
const pick=f=>{ff=f;document.querySelectorAll(".chip[data-ff]").forEach(x=>x.setAttribute("aria-pressed",String(x.dataset.ff===f)))};
document.addEventListener("click",e=>{const c=e.target.closest(".chip[data-ff]");if(!c)return;pick(c.dataset.ff);count()});
// The chosen tab is remembered in this browser. The kind goes back to all, since the other tab may not have it.
const showView=()=>document.querySelectorAll("[data-view]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.view===vw)));
document.addEventListener("click",e=>{const b=e.target.closest("[data-view]");if(!b)return;vw=b.dataset.view;try{localStorage.setItem("sente.view",vw)}catch(_){}showView();apply()});
// After the card changes, focus moves to the new one, so keyboard and screen reader users land on it.
const toCard=()=>{if(!document.body.classList.contains("one"))return;const li=document.querySelector("li[data-k]:not([hidden])");if(li){li.tabIndex=-1;li.focus({preventScroll:true});if(li.getBoundingClientRect().top<0)li.scrollIntoView({block:"start"})}};
document.addEventListener("click",e=>{const g=e.target.closest("[data-go]");
if(g){pin=g.dataset.go;putOff.delete(pin);apply();toCard();return}
if(e.target.closest("#later")){const li=document.querySelector("li[data-k]:not([hidden])");if(!li)return;pin="";putOff.delete(li.dataset.k);putOff.add(li.dataset.k);apply();toCard()}});
document.addEventListener("click",e=>{const b=e.target.closest("button[data-more]");if(!b)return;const s=b.closest("section"),n=limit.get(s)||STEP;limit.set(s,n+STEP);
const before=new Set(s.querySelectorAll("li[data-k]:not([hidden])"));apply();
// Focus goes to the first card that was added, so the keyboard carries on from there.
const li=[...s.querySelectorAll("li[data-k]:not([hidden])")].find(x=>!before.has(x));if(li){li.tabIndex=-1;li.focus({preventScroll:true})}});
const showMode=()=>document.querySelectorAll("[data-mode]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.mode===md)));
document.addEventListener("click",e=>{const b=e.target.closest("[data-mode]");if(!b||b.dataset.mode===md)return;md=b.dataset.mode;try{localStorage.setItem("sente.mode",md)}catch(_){}showMode();pick("");count()});
[fq,fpr,frepo].forEach(x=>{if(x)x.addEventListener("input",apply)});
const acct=document.querySelector("details.acct");
document.addEventListener("click",e=>{if(acct&&acct.open&&!acct.contains(e.target))acct.open=false});
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&acct&&acct.open){acct.open=false;acct.querySelector("summary").focus()}});
document.addEventListener("click",async e=>{const a=e.target.closest("a[data-theme-to]");if(!a||e.metaKey||e.ctrlKey||e.shiftKey)return;e.preventDefault();
document.documentElement.dataset.theme=a.dataset.themeTo;document.querySelectorAll("a[data-theme-to]").forEach(x=>{if(x===a)x.setAttribute("aria-current","true");else x.removeAttribute("aria-current")});
// The answer sets the cookie and points at the page, which is already here.
try{await fetch(a.href,{redirect:"manual"})}catch(_){say(S.failed,true)}});
// Only copies: sente never starts an AI by itself.
document.addEventListener("click",async e=>{const b=e.target.closest("button[data-ask]");if(!b)return;const li=b.closest("li"),a=li.querySelector(".rt"),n=li.dataset.k.split("#")[1];
// No title here: on a public repo anyone can write one, and this text goes to an AI as the person's own words.
const put={"\u0001":li.dataset.repo,"\u0002":li.dataset.pr==="1"?S.askPr:S.askIssue,"\u0003":n};
const text=S.askHead.replace(/[\u0001-\u0003]/g,c=>put[c])+"\\n"+(a.href?a.href+"\\n":"")+"\\n"+S.askAi[b.dataset.ask]+"\\n\\n"+S.askNote;
try{await navigator.clipboard.writeText(text);say(S.copied)}catch(_){say(S.copyFailed,true)}});
// 410: the card was merged or closed after this page was drawn. Take it out like a finished one.
const dropCard=li=>{li.remove();count();toCard();say(S.gone)};
const el=(t,c,x)=>{const n=document.createElement(t);if(c)n.className=c;if(x!=null)n.textContent=x;return n};
// A box under the card that a button opens and closes. What it shows is asked for once, the first time it opens.
const panel=(at,cls,url,show,hide,fill)=>{const got=new WeakSet();
document.addEventListener("click",async e=>{const b=e.target.closest(at);if(!b)return;const li=b.closest("li"),box=li.querySelector(cls);if(!box)return;
if(!box.hidden){box.hidden=true;b.textContent=show;b.setAttribute("aria-expanded","false");return}
box.hidden=false;b.textContent=hide;b.setAttribute("aria-expanded","true");if(got.has(li))return;
box.textContent="";box.append(el("p","nt",S.loading));
let d=null,why="";try{const r=await fetch(url,{method:"POST",headers:{"content-type":"application/json","x-sente":"1"},body:JSON.stringify({key:li.dataset.k})});
if(r.status===410){dropCard(li);return}if(r.ok)d=await r.json();else why=whyOf(r)}catch(_){}
box.textContent="";if(!d){box.append(el("p","nt",why||S.failed));return}
got.add(li);fill(box,d)})};
// Other people wrote the description: it goes in as text only, never as HTML.
panel("button[data-body]",".body","/api/body",S.showBody,S.hideBody,(box,d)=>{
if(!d.text){box.append(el("p","nt",S.noBody));return}
box.append(el("div","tx",d.text));if(d.cut)box.append(el("p","nt",S.bodyCut))});
panel("button[data-diff]",".diff","/api/files",S.show,S.hide,(box,d)=>{
for(const f of d.files){const df=el("div","df");const h=el("div","dh");h.append(el("span","",f.from?f.from+" → "+f.name:f.name),el("span","st",Object.hasOwn(S.fileStatus,f.status)?S.fileStatus[f.status]:f.status),el("span","a","+"+f.add),el("span","d","-"+f.del));df.append(h);
if(f.patch==null){df.append(el("p","nt",S.noPatch))}else{const pre=el("pre");for(const line of f.patch.split("\\n")){const c=line[0];pre.append(el("span",c==="+"?"ad":c==="-"?"dl":c==="@"?"hk":"",line||" "))}df.append(pre);if(f.cut)df.append(el("p","nt",S.cut))}
box.append(df)}
if(d.more)box.append(el("p","nt",d.total==null?S.moreU.replace("\\u0001",String(d.files.length)):S.more.replace("\\u0001",String(d.files.length)).replace("\\u0002",String(d.total))))});
const lock=(li,on)=>{li.querySelectorAll("button[data-m],button[data-to]").forEach(x=>x.disabled=on);if(on)li.dataset.busy="1";else delete li.dataset.busy};
// To the other tab, and back with Undo.
document.addEventListener("click",async e=>{const b=e.target.closest("button[data-to]");if(!b)return;const li=b.closest("li");if(li.dataset.busy)return;
const move=async to=>{let ok=false,why="",no=false;lock(li,true);try{const r=await fetch("/api/mode",{method:"POST",headers:{"content-type":"application/json","x-sente":"1"},body:JSON.stringify({key:li.dataset.k,to})});ok=r.ok;no=r.status===410;if(!ok)why=whyOf(r)}catch(_){}
acts++;lock(li,false);if(no)dropCard(li);else if(ok)li.dataset.w=to;else say(why||S.failed,true);return ok};
const to=b.dataset.to,from=li.dataset.w;if(!(await move(to)))return;count();toCard();
say(to==="work"?S.movedWork:S.movedJudge,false,async()=>{if(li.dataset.busy||!(await move(from)))return;pin=li.dataset.k;putOff.delete(pin);count();toCard()})});
document.addEventListener("click",async e=>{const b=e.target.closest("button[data-m]");if(!b)return;const li=b.closest("li");
if(li.dataset.busy)return;const m=b.dataset.m;
if(m==="merge"&&!(await ask(S.ask.replace("\\u0000",b.dataset.t),S.merge,S.note)))return;
if(m==="close"&&!(await ask((b.dataset.r==="completed"?S.askDone:S.askSkip).replace("\\u0000",b.dataset.t),b.dataset.r==="completed"?S.closeDone:S.closeSkip,S.closeNote)))return;
const send=async mk=>{let ok=false,why="",week,no=false,gh=false;try{const r=mk==="merge"
?await fetch("/api/merge",{method:"POST",headers:{"content-type":"application/json","x-sente":"1"},body:JSON.stringify({key:li.dataset.k,sha:b.dataset.sha})})
:mk==="close"?await fetch("/api/close",{method:"POST",headers:{"content-type":"application/json","x-sente":"1"},body:JSON.stringify({key:li.dataset.k,reason:b.dataset.r})})
:await fetch("/api/mark",{method:"POST",headers:{"content-type":"application/json","x-sente":"1"},body:JSON.stringify({key:li.dataset.k,mark:mk})});
ok=r.ok;no=r.status===410;if(!ok){why=whyOf(r);gh=["guarded","not_clean","not_merged"].includes(r.headers.get("x-sente-error"))}else week=(await r.json()).week;}catch(_){}acts++;return[ok,why,week,no,gh]};
lock(li,true);const prev=li.dataset.m;const[ok,why,week,no,gh]=await send(m);lock(li,false);
if(no){dropCard(li);return}
// Where only GitHub can go on, the way there comes with the reason.
if(!ok){say(why||S.failed,true,null,gh&&li.querySelector(".rt").href);return}
if(m==="merge"||m==="close"){li.remove();const nw7=document.getElementById("n-week");if(nw7&&week!=null)nw7.textContent=week;count();toCard();say(m==="merge"?S.merged:b.dataset.r==="completed"?S.closedDone:S.closedSkip);return}
li.dataset.m=m;count();toCard();
// A sorting can be taken back once, right after: the same request with the card's earlier sorting.
say(S[m],false,async()=>{if(li.dataset.busy)return;lock(li,true);const[ok2,why2,,no2]=await send(prev);lock(li,false);if(no2)dropCard(li);else if(ok2){li.dataset.m=prev;if(prev==="todo"){pin=li.dataset.k;putOff.delete(pin)}count();toCard()}else say(why2||S.failed,true)})})
// The page draws every sorting; show only the chosen one (to do) and its counts from the start.
;
// Anything new? Asked once a minute while the page is on screen, and on coming back to it. Reading it costs one row.
// When the number moved, the fresh page is compared with this one card by card: the person's own buttons move it too,
// and GitHub reports them back at any time, but then both show the same.
const nw=document.getElementById("news");let rev=nw?Number(nw.dataset.rev):0,asked=Date.now(),busy=false;
const shown=doc=>[...doc.querySelectorAll("li[data-k]")].map(li=>[li.dataset.k,li.dataset.m,li.dataset.w,li.dataset.v].join(" ")).sort().join("\\n");
const news=async()=>{if(!nw||busy||document.hidden||!nw.firstChild.hidden||document.querySelector("li[data-busy]"))return;busy=true;asked=Date.now();const was=acts;
try{const r=await fetch("/api/rev",{cache:"no-store"});const d=r.ok?await r.json():{};
if(typeof d.rev==="number"&&d.rev!==rev){const p=await fetch("/",{cache:"no-store",headers:{"x-sente":"1"}});const doc=new DOMParser().parseFromString(p.ok?await p.text():"","text/html"),n=doc.getElementById("news");
// A page read before a button's work was saved says nothing; the next round asks again.
if(n&&acts===was&&!document.querySelector("li[data-busy]")){if(shown(doc)===shown(document))rev=Number(n.dataset.rev);else nw.firstChild.hidden=false}}}catch(_){}busy=false};
if(nw){setInterval(news,60000);document.addEventListener("visibilitychange",()=>{if(Date.now()-asked>5000)news()});
// Showing the changes redraws the page, but keeps the place: the card in view, cards put off, and the filters.
nw.querySelector("button").onclick=()=>redraw()}
const redraw=msg=>{const li=document.body.classList.contains("one")&&document.querySelector("li[data-k]:not([hidden])");
try{sessionStorage.setItem("sente.keep",JSON.stringify({msg,pg,md,pin:li?li.dataset.k:"",put:[...putOff],sg,ff,q:fq?fq.value:"",pr:fpr?fpr.value:"",rp:frepo?frepo.value:"",ov:ok?[oq.value,ok.value,opr.value,orepo.value]:null}))}catch(_){}location.reload()};
// Hide a repo or show it again. The server decides what is on the page, so it is drawn again, in the same place.
document.addEventListener("click",async e=>{const b=e.target.closest("[data-hide],[data-show]");if(!b||b.disabled)return;b.disabled=true;const hidden=!!b.dataset.hide;let ok=false,why="";
try{const r=await fetch("/api/repo",{method:"POST",headers:{"content-type":"application/json","x-sente":"1"},body:JSON.stringify({repo:b.dataset.hide||b.dataset.show,hidden})});ok=r.ok;why=whyOf(r,S.hideFailed)}catch(_){}
if(!ok){b.disabled=false;say(why||S.hideFailed,true);return}
// A card's button still at work is waited for: its answer would be lost with the page.
while(document.querySelector("li[data-busy]"))await new Promise(r=>setTimeout(r,200));
redraw(hidden?S.didHide:S.didShow)});
const sy=document.getElementById("sync");if(sy)sy.onclick=async()=>{sy.disabled=true;sy.textContent=S.syncing;let r=null,d={};
try{r=await fetch("/api/refresh",{method:"POST",headers:{"x-sente":"1"}});if(r.ok)d=await r.json()}catch(_){}
sy.disabled=false;sy.textContent=S.syncNow;
if(!r||!r.ok){say(r&&r.status===429?S.syncSoon:whyOf(r,S.syncFailed),true);return}
// Not while a card's button is still at work: its answer would be lost with the page.
if(document.querySelector("li[data-busy]")||dlg.open){say(S.synced);news();return}
redraw(d.done?S.synced:S.syncedPart)};
try{const k=JSON.parse(sessionStorage.getItem("sente.keep")||"null");sessionStorage.removeItem("sente.keep");
if(k){if(k.msg)say(k.msg);if(k.pg)pg=k.pg;if(k.md)md=k.md;pin=k.pin;k.put.forEach(x=>putOff.add(x));if(fq)fq.value=k.q;if(fpr)fpr.value=k.pr;if(frepo){frepo.value=k.rp;if(frepo.selectedIndex<0)frepo.value=""}
if(ok&&k.ov){[oq.value,ok.value,opr.value,orepo.value]=k.ov;if(orepo.selectedIndex<0)orepo.value=""}
sg=k.sg;document.querySelectorAll(".seg[data-seg]").forEach(x=>x.setAttribute("aria-pressed",String(x.dataset.seg===sg)));
if([...document.querySelectorAll(".chip[data-ff]")].some(x=>x.dataset.ff===k.ff))pick(k.ff)}}catch(_){}
showPage();showMode();showView();count()})();`;
