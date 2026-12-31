// sente (working name): one Worker for the page, the API, the GitHub webhook and the MCP endpoint (src/ai.ts).

import { readSession, signSession, verifyWebhook, type Session } from "./lib/crypto.ts";
import { type Access, addLabels, branchGuarded, mergeRole, getPull, mergePull, closeIssue, pullFiles, issueBody, canRead, prState, type PrState, Budget, BudgetExhausted, currentLabels, installationRepos, installationToken, closedPage, issuesPage, loginUser, PAGE, removeLabel, type Repo } from "./lib/github.ts";
import { safeUrl, toCard } from "./lib/cards.ts";
import { isAllowed, wordList } from "./lib/allow.ts";
import { trimBody } from "./lib/body.ts";
import { trimDiff } from "./lib/diff.ts";
import { readEvent, type Change } from "./lib/hook.ts";
import { GITHUB, isHost } from "./lib/hosts.ts";
import { LABELS, labelChanges, markOf, MODE_LABELS, type Mark } from "./lib/labels.ts";
import { groupOf, groupRows, type Mode, modeOf, type PrRow } from "./lib/prlist.ts";
import { type ErrorCode, isLang, pickLang, type Lang } from "./lib/i18n.ts";
import { refuse } from "./lib/refuse.ts";
import { APP_JS, type CardRow, deletedPage, deletePage, errorPage, homeBody, landing, layout, previewNote, signInAgain, type Start, isTheme, type Theme } from "./lib/page.ts";
import { formToken, sameString } from "./lib/oauth.ts";
import { aiRoute, forgetAi, sweepAi } from "./ai.ts";
import { SAMPLE_LOGIN, SAMPLE_UID, sampleAction, sampleBody, sampleFiles, seedSamples } from "./lib/preview.ts";

export interface Env {
  DB: D1Database;
  GITHUB_APP_ID: string;
  GITHUB_APP_PRIVATE_KEY: string;
  GITHUB_WEBHOOK_SECRET: string;
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
  SESSION_SECRET: string;
  /** Optional. External requests one invocation may make (default 45, under the Workers Free limit of 50). */
  SUBREQUEST_BUDGET?: string;
  /** Optional. D1 queries one sync run may make (default 40, under the Workers Free limit of 50). */
  D1_BUDGET?: string;
  /** Optional. Label names that mark a card as urgent (commas or spaces between them, any case). Unset: none. */
  URGENT_LABELS?: string;
  /** Optional. GitHub logins allowed to use this sente (commas or spaces between them). Unset: anyone. */
  ALLOWED_LOGINS?: string;
  /** Optional. The GitHub App's name in its address (github.com/apps/<name>), for the link that installs it. Unset: no link. */
  GITHUB_APP_SLUG?: string;
  /** Set to "1" only in the `previews` block: made-up cards, no sign-in, nothing sent to GitHub (lib/preview.ts). */
  PREVIEW?: string;
}

const SOURCE_URL = "https://github.com/shibuhachi-works/sente";
const DAY = 86_400_000;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const budgetOf = (env: Env, used = 0) => new Budget(Math.max(0, (Number(env.SUBREQUEST_BUDGET) || 45) - used));
// D1 has its own per-invocation limit (50 queries on Workers Free; a batch counts as one). Sync work stops at 40,
// leaving room for the lease release and the request's own queries.
const dbBudgetOf = (env: Env, used = 0) => new Budget(Math.max(0, (Number(env.D1_BUDGET) || 40) - used));

/** A D1 handle that counts each query or batch against `b` and throws BudgetExhausted before going over. */
export function meteredDB(db: D1Database, b: Budget): D1Database {
  const wrap = (st: D1PreparedStatement): D1PreparedStatement => new Proxy(st, {
    get(t, k) {
      if (k === "__inner") return t;
      if (k === "bind") return (...a: unknown[]) => wrap(t.bind(...a));
      if (k === "run" || k === "all" || k === "first" || k === "raw") return (...a: unknown[]) => { b.take(); return (t as never as Record<string, (...x: unknown[]) => unknown>)[k as string](...a); };
      const v = Reflect.get(t, k);
      return typeof v === "function" ? v.bind(t) : v;
    },
  });
  return new Proxy(db, {
    get(t, k) {
      if (k === "prepare") return (sql: string) => wrap(t.prepare(sql));
      if (k === "batch") return (list: D1PreparedStatement[]) => { b.take(); return t.batch(list.map((x) => (x as never as { __inner?: D1PreparedStatement }).__inner ?? x)); };
      const v = Reflect.get(t, k);
      return typeof v === "function" ? v.bind(t) : v;
    },
  });
}
const CSP = "default-src 'none'; script-src 'self'; img-src https://avatars.githubusercontent.com; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

const cookie = (req: Request, name: string) => (req.headers.get("cookie") || "").split(/;\s*/).find((c) => c.startsWith(name + "="))?.slice(name.length + 1) ?? null;
const setCookie = (name: string, value: string, maxAge: number) => `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
const html = (lang: Lang, body: string, theme: Theme, formAction = "") =>
  new Response(layout(lang, body, SOURCE_URL, theme), { headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": formAction ? CSP.replace("form-action 'self'", `form-action 'self' ${formAction}`) : CSP } });
/** A page of its own that says why something could not be done, for requests the browser itself made. */
const errorHtml = (req: Request, code: ErrorCode, status: number, signIn = false) => {
  const page = html(langOf(req), errorPage(langOf(req), code, signIn), themeOf(req));
  return new Response(page.body, { status, headers: page.headers });
};
/** Where sign-in may send the person back to: only the page that asks to connect an AI, or the connections page. */
const nextOk = (v: string | null): v is string => !!v && v.length < 3000 && (v.startsWith("/oauth/authorize?") || v === "/connections") && !/[\\\s]/.test(v);
/** The colours the person chose in this browser; the device's own unless they did. */
const themeOf = (req: Request): Theme => { const c = cookie(req, "sente_theme"); return isTheme(c) ? c : "auto"; };
const langOf = (req: Request): Lang => pickLang(cookie(req, "sente_lang"), req.headers.get("accept-language"));

async function cardsOf(env: Env, uid: number): Promise<CardRow[]> {
  // Only cards from installations whose repo access was checked at a recent login.
  const r = await env.DB.prepare(
    "SELECT c.host, c.owner, c.repo, c.number, c.is_pr, c.title, c.url, c.labels, c.kind, c.created_at, c.assignees, r.can_merge AS can_close FROM cards c " +
    "JOIN repos r ON r.user_id = c.user_id AND r.host = c.host AND r.owner = c.owner AND r.name = c.repo " +
    "JOIN installations i ON i.user_id = r.user_id AND i.installation_id = r.installation_id " +
    `WHERE c.user_id = ? AND ${FRESH} ORDER BY c.created_at`,
  ).bind(uid).all<CardRow>();
  return r.results;
}

async function prRows(env: Env, uid: number): Promise<PrRow[]> {
  // Open PRs from installations whose repo access was checked at a recent login, with their copied state.
  const r = await env.DB.prepare(
    "SELECT c.host, c.owner, c.repo, c.number, c.title, c.url, c.labels, c.created_at, c.assignees, r.can_merge, " +
    "p.head_sha, p.merge_state, p.checks, p.review, p.review_comments, p.additions, p.deletions, p.changed_files, p.reviewers FROM cards c " +
    "JOIN repos r ON r.user_id = c.user_id AND r.host = c.host AND r.owner = c.owner AND r.name = c.repo " +
    "JOIN installations i ON i.user_id = r.user_id AND i.installation_id = r.installation_id " +
    "LEFT JOIN pr_status p ON p.user_id = c.user_id AND p.host = c.host AND p.owner = c.owner AND p.repo = c.repo AND p.number = c.number " +
    `WHERE c.user_id = ? AND c.is_pr = 1 AND ${FRESH}`,
  ).bind(uid).all<PrRow>();
  return r.results;
}

/** The user's change number (migration 0007), or null where it cannot be read; the page then does not ask for news. */
async function revOf(env: Env, uid: number): Promise<number | null> {
  try {
    return (await env.DB.prepare("SELECT rev FROM users WHERE id = ?").bind(uid).first<{ rev: number }>())?.rev ?? null;
  } catch {
    return null;
  }
}

/** Repos the person hid, as owner/name. None where it cannot be read (before migration 0009). */
async function hiddenRepos(env: Env, uid: number): Promise<string[]> {
  try {
    return (await env.DB.prepare("SELECT owner, name FROM repos WHERE user_id = ? AND hidden = 1 ORDER BY owner, name").bind(uid).all<Repo>()).results.map((r) => `${r.owner}/${r.name}`);
  } catch {
    return [];
  }
}

/** Hide one repo from the person's own page, or show it again. Nothing changes on GitHub or for anyone else. */
async function hideRepo(req: Request, env: Env, s: Session): Promise<Response> {
  if (req.headers.get("x-sente") !== "1") return refuse("bad_request", 403, "forbidden");
  const { repo, hidden } = (await req.json().catch(() => ({}))) as { repo?: unknown; hidden?: unknown };
  const m = REPO_RE.exec(typeof repo === "string" ? repo : "");
  if (!m || typeof hidden !== "boolean") return refuse("bad_request", 400, "bad request");
  const r = await env.DB.prepare("UPDATE repos SET hidden = ? WHERE user_id = ? AND host = ? AND owner = ? AND name = ?").bind(hidden ? 1 : 0, s.uid, GITHUB, m[1], m[2]).run();
  if (!r.meta.changes) return refuse("repo_gone", 404, "not found");
  // So the person's other open pages notice.
  await env.DB.prepare("UPDATE users SET rev = rev + 1 WHERE id = ?").bind(s.uid).run();
  return Response.json({ ok: true });
}

/** What the person cleared with sente's own buttons in the last 7 days; a card counts once. */
const weekOf = (env: Env, uid: number) => env.DB.prepare(
  "SELECT COUNT(*) AS n FROM (SELECT DISTINCT host, owner, repo, number FROM history WHERE user_id = ? AND at >= datetime('now', '-7 days') AND action IN ('merge', 'done', 'skip'))",
).bind(uid);

/** Why a person has no cards yet, or null when their repos have been read and there is simply nothing open. */
async function startOf(env: Env, uid: number): Promise<Start | null> {
  const r = await env.DB.prepare(
    "SELECT (SELECT COUNT(*) FROM installations WHERE user_id = ?) AS insts, COUNT(*) AS repos, COUNT(r.synced_at) AS synced FROM repos r " +
    "JOIN installations i ON i.user_id = r.user_id AND i.installation_id = r.installation_id " +
    `WHERE r.user_id = ? AND ${FRESH}`,
  ).bind(uid, uid).first<{ insts: number; repos: number; synced: number }>();
  if (!r || r.synced) return null;
  return !r.insts ? "install" : !r.repos ? "repos" : "loading";
}

/** The page on GitHub where the App is installed and its repos are chosen, or null when its name is not set. */
const installUrl = (env: Env): string | null => {
  const slug = (env.GITHUB_APP_SLUG ?? "").trim();
  return /^[A-Za-z0-9-]+$/.test(slug) ? `https://github.com/apps/${slug}/installations/new` : null;
};

async function home(env: Env, s: Session | null, lang: Lang, theme: Theme): Promise<Response> {
  if (!s) return html(lang, landing(lang), theme);
  if (await needsSignIn(env, s.uid)) return html(lang, signInAgain(lang), theme);
  // Read before the cards: a change that lands in between is then announced rather than missed.
  const rev = await revOf(env, s.uid);
  const week = (await weekOf(env, s.uid).first<{ n: number }>())?.n ?? 0;
  // Pull requests first, grouped by what they need; then the other cards. Held and waiting cards come too: the
  // page shows one sorting at a time, so they can be looked over and put back.
  const groups = groupRows(await prRows(env, s.uid));
  const cards = (await cardsOf(env, s.uid)).filter((c) => !c.is_pr);
  const isPreview = env.PREVIEW === "1";
  // Asked only when there is no card at all: a webhook can bring a card before the first sync, and it is then shown.
  const empty = !cards.length && !Object.values(groups).some((g) => g.length);
  const start = empty && !isPreview ? await startOf(env, s.uid) : null;
  // uid 0: the made-up user has no picture on GitHub, so the page shows a letter instead.
  const body = homeBody(lang, { login: s.login, uid: isPreview ? 0 : s.uid, groups, cards, hidden: await hiddenRepos(env, s.uid), rev, week, theme, urgent: wordList(env.URGENT_LABELS), start, installUrl: installUrl(env) });
  return html(lang, (isPreview ? previewNote(lang) : "") + body, theme);
}

/** Every request to a preview except the ones that need neither a session nor GitHub (language, script, health).
 *  It runs before any session is read and never reaches the code that calls GitHub. */
async function preview(req: Request, env: Env, path: string): Promise<Response> {
  const at = `${req.method} ${path}`;
  if (at === "GET /") {
    await seedSamples(env.DB);
    const page = await home(env, { uid: SAMPLE_UID, login: SAMPLE_LOGIN, exp: 0 }, langOf(req), themeOf(req));
    // The script asked for the page to compare it: make one card differ, so the notice can be tried.
    return req.headers.get("x-sente") === "1" ? new Response((await page.text()).replace('data-v="', 'data-v="x'), { headers: page.headers }) : page;
  }
  // Always "something changed", so the notice can be seen a minute after opening the page.
  if (at === "GET /api/rev") return Response.json({ rev: -1 }, { headers: { "cache-control": "no-store" } });
  if (at === "POST /api/refresh") return Response.json({ ok: true, done: true });
  if (at === "GET /auth/login") return new Response(null, { status: 302, headers: { location: "/" } });
  if (at === "GET /auth/logout") return html(langOf(req), previewNote(langOf(req)) + landing(langOf(req)), themeOf(req));
  const lang = langOf(req);
  if (at === "GET /account/delete") return html(lang, previewNote(lang) + deletePage(lang, SAMPLE_LOGIN, ""), themeOf(req));
  if (at === "POST /account/delete") return new Response(null, { status: 303, headers: { location: "/account/deleted" } });
  if (at === "GET /account/deleted") return html(lang, previewNote(lang) + deletedPage(lang), themeOf(req));
  if (at === "POST /api/mark" || at === "POST /api/mode" || at === "POST /api/close" || at === "POST /api/merge") return sampleAction(req);
  if (at === "POST /api/repo") return req.headers.get("x-sente") === "1" ? Response.json({ ok: true }) : refuse("bad_request", 403, "forbidden");
  if (at === "POST /api/files") {
    const r = await sampleAction(req);
    return r.ok ? Response.json(trimDiff(sampleFiles(), 0), { headers: { "cache-control": "no-store" } }) : r;
  }
  if (at === "POST /api/body") {
    const r = await sampleAction(req);
    return r.ok ? Response.json(trimBody(sampleBody()), { headers: { "cache-control": "no-store" } }) : r;
  }
  return new Response("not found", { status: 404 });
}

const REPO_RE = /^([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/;
// host:owner/repo#number
const KEY_RE = /^([a-z]+):([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)#([0-9]+)$/;

/** The card is not on this person's list (any more), mostly because it was merged or closed after the page was drawn.
 *  Its own status, so the page can take the card out instead of showing an error. */
const gone = () => refuse("gone", 410, "this card is no longer on your list");

async function mark(req: Request, env: Env, s: Session): Promise<Response> {
  const { key, mark } = (await req.json().catch(() => ({}))) as { key?: string; mark?: Mark };
  if (!["hold", "wait", "todo"].includes(mark as string)) return refuse("bad_request", 400, "bad request");
  const own = await labelCard(req, env, s, key);
  if (own instanceof Response) return own;
  const { token, repo, n, where } = own;
  // Work from GitHub's labels now, not the copy in D1: a person or an AI may have changed them since the last sync.
  const labels = await currentLabels(token, repo, n);
  const { add, remove } = labelChanges(labels, mark as Mark);
  await addLabels(token, repo, n, add);
  // Remove every sorting label except the one asked for, even one we did not see, so the card ends with one mark
  // if another update added one in between. A label that is already gone is fine.
  const keep = mark === "todo" ? null : LABELS[mark as "hold" | "wait"];
  for (const l of Object.values(LABELS)) if (l !== keep) await removeLabel(token, repo, n, l, true);
  const ours = Object.values(LABELS) as string[];
  const next = labels.filter((l) => !ours.includes(l)).concat(keep ? [keep] : []);
  await env.DB.batch([
    ...saveLabels(env, where, next),
    env.DB.prepare("INSERT INTO history (user_id, host, owner, repo, number, action) VALUES (?, ?, ?, ?, ?, ?)").bind(...where, mark as string),
  ]);
  return Response.json({ ok: true });
}

/** Move a card to the other tab. The choice is kept as a label only where it differs from the tab sente would pick
 *  by itself, so a card moved back carries no leftover label and follows its state again. */
async function moveMode(req: Request, env: Env, s: Session): Promise<Response> {
  const { key, to } = (await req.json().catch(() => ({}))) as { key?: string; to?: Mode };
  if (to !== "judge" && to !== "work") return refuse("bad_request", 400, "bad request");
  const own = await labelCard(req, env, s, key);
  if (own instanceof Response) return own;
  const { token, repo, n, where } = own;
  const row = await env.DB.prepare(
    "SELECT c.is_pr, p.head_sha, p.merge_state, p.checks, p.review FROM cards c " +
    "LEFT JOIN pr_status p ON p.user_id = c.user_id AND p.host = c.host AND p.owner = c.owner AND p.repo = c.repo AND p.number = c.number " +
    "WHERE c.user_id = ? AND c.host = ? AND c.owner = ? AND c.repo = ? AND c.number = ?",
  ).bind(...where).first<PrRow & { is_pr: number }>();
  if (!row) return gone();
  const ours = Object.values(MODE_LABELS) as string[];
  const labels = await currentLabels(token, repo, n);
  const rest = labels.filter((l) => !ours.includes(l));
  const want = modeOf(!!row.is_pr, rest, row.is_pr ? groupOf(row) : undefined) === to ? null : MODE_LABELS[to];
  if (want && !labels.includes(want)) await addLabels(token, repo, n, [want]);
  for (const l of ours) if (l !== want) await removeLabel(token, repo, n, l, true);
  await env.DB.batch(saveLabels(env, where, want ? [...rest, want] : rest));
  return Response.json({ ok: true });
}

type CardKey = readonly [uid: number, host: string, owner: string, repo: string, number: number];

/** The card a label button was pressed on and a token to change it, or the refusal: only the user's own card, with a
 *  recent repo check, in a repo where this person may change labels on GitHub. */
async function labelCard(req: Request, env: Env, s: Session, key: unknown): Promise<Response | { token: string; repo: Repo; n: number; where: CardKey }> {
  if (req.headers.get("x-sente") !== "1") return refuse("bad_request", 403, "forbidden");
  const m = KEY_RE.exec(typeof key === "string" ? key : "");
  if (!m || !isHost(m[1]) || m[1] !== GITHUB) return refuse("bad_request", 400, "bad request");
  const where = [s.uid, m[1], m[2], m[3], Number(m[4])] as const;
  const row = await env.DB.prepare(
    `SELECT r.installation_id AS inst, r.can_write AS w, (${FRESH}) AS fresh FROM cards c ` +
    "JOIN repos r ON r.user_id = c.user_id AND r.host = c.host AND r.owner = c.owner AND r.name = c.repo " +
    "JOIN installations i ON i.user_id = r.user_id AND i.installation_id = r.installation_id " +
    "WHERE c.user_id = ? AND c.host = ? AND c.owner = ? AND c.repo = ? AND c.number = ?",
  ).bind(...where).first<{ inst: number | null; w: number; fresh: number }>();
  if (!row || !row.inst) return gone(); // only the user's own cards
  // Permissions older than ACCESS_DAYS are not trusted: GitHub may have taken them away since.
  if (!row.fresh) return refuse("sign_in", 401, "sign in again");
  // The App could change labels anywhere it is installed; act only where this person may change them on GitHub.
  if (!row.w) return refuse("no_labels", 403, "you cannot change labels in this repo");
  return { token: await installationToken(env.GITHUB_APP_ID, env.GITHUB_APP_PRIVATE_KEY, row.inst), repo: { owner: m[2], name: m[3] }, n: Number(m[4]), where };
}

/** Save a card's new labels. A scan under way may have staged the card already; the change goes there too, so the
 *  swap does not undo it. */
const saveLabels = (env: Env, where: CardKey, labels: string[]) => ["cards", "cards_stage"].map((t) =>
  env.DB.prepare(`UPDATE ${t} SET labels = ? WHERE user_id = ? AND host = ? AND owner = ? AND repo = ? AND number = ?`).bind(JSON.stringify([...labels].sort()), ...where));

/** Read this user's repos from GitHub now, when they press the button. At most once a minute per person, counted from
 *  the last sync of any kind: one run makes at most 45 requests, so this stays well under GitHub's hourly limit. */
async function refresh(req: Request, env: Env, s: Session): Promise<Response> {
  if (req.headers.get("x-sente") !== "1") return refuse("bad_request", 403, "forbidden");
  if (await needsSignIn(env, s.uid)) return refuse("sign_in", 401, "sign in again");
  // Checked and taken in one statement, so two presses at once cannot both go through.
  const r = await env.DB.prepare(
    "UPDATE users SET sync_tried_at = datetime('now') WHERE id = ? AND (sync_tried_at IS NULL OR sync_tried_at <= datetime('now', '-60 seconds'))",
  ).bind(s.uid).run();
  if (!r.meta.changes) return refuse("too_soon", 429, "updated less than a minute ago");
  try {
    const { done } = await syncUser(env, s.uid, budgetOf(env), dbBudgetOf(env, 4), 1);
    return Response.json({ ok: true, done: done && !(await prsLeft(env, s.uid)) });
  } catch (e) {
    console.error("refresh", e instanceof Error ? e.message : "failed");
    return refuse("github_down", 502, "GitHub could not be read");
  }
}

/** Whether any open PR's state was not read in the last minute. One run reads only a few PRs, and the card scan can
 *  bring in new ones after that, so a finished scan alone does not mean everything is up to date. */
async function prsLeft(env: Env, uid: number): Promise<boolean> {
  return !!(await env.DB.prepare(
    "SELECT 1 AS n FROM cards c JOIN repos r ON r.user_id = c.user_id AND r.host = c.host AND r.owner = c.owner AND r.name = c.repo " +
    "JOIN installations i ON i.user_id = r.user_id AND i.installation_id = r.installation_id " +
    "LEFT JOIN pr_status p ON p.user_id = c.user_id AND p.host = c.host AND p.owner = c.owner AND p.repo = c.repo AND p.number = c.number " +
    `WHERE c.user_id = ? AND c.host = ? AND c.is_pr = 1 AND ${FRESH} AND (p.checked_at IS NULL OR p.checked_at < datetime('now', '-1 minutes')) LIMIT 1`,
  ).bind(uid, GITHUB).first());
}

/** Close one of this user's open issues as done or won't do, only when they press its button on the page.
 *  Refused unless the card is their issue, their repo access is fresh, and GitHub says right now that they may
 *  write there (the App's token could close issues anywhere it is installed). */
async function close(req: Request, env: Env, s: Session): Promise<Response> {
  if (req.headers.get("x-sente") !== "1") return refuse("bad_request", 403, "forbidden");
  const { key, reason } = (await req.json().catch(() => ({}))) as { key?: string; reason?: string };
  const m = KEY_RE.exec(key || "");
  if (!m || !isHost(m[1]) || m[1] !== GITHUB || (reason !== "completed" && reason !== "not_planned")) return refuse("bad_request", 400, "bad request");
  const [, host, owner, repo, num] = m;
  const n = Number(num);
  const row = await env.DB.prepare(
    // can_merge is write, maintain or admin: the same bar the live check below uses, so the buttons show only
    // where the close will be allowed (triage can sort labels but is not let close here).
    `SELECT r.installation_id AS inst, r.can_merge AS w, (${FRESH}) AS fresh FROM cards c ` +
    "JOIN repos r ON r.user_id = c.user_id AND r.host = c.host AND r.owner = c.owner AND r.name = c.repo " +
    "JOIN installations i ON i.user_id = r.user_id AND i.installation_id = r.installation_id " +
    "WHERE c.user_id = ? AND c.host = ? AND c.owner = ? AND c.repo = ? AND c.number = ? AND c.is_pr = 0",
  ).bind(s.uid, host, owner, repo, n).first<{ inst: number | null; w: number; fresh: number }>();
  if (!row || !row.inst) return gone();
  if (!row.fresh) return refuse("sign_in", 401, "sign in again");
  if (!row.w) return refuse("no_close", 403, "you cannot close issues in this repo");
  const token = await installationToken(env.GITHUB_APP_ID, env.GITHUB_APP_PRIVATE_KEY, row.inst);
  const r = { owner, name: repo };
  if (!(await mergeRole(token, r, s.login))) return refuse("no_close", 403, "you cannot close issues in this repo");
  try {
    await closeIssue(token, r, n, reason);
  } catch {
    return refuse("not_closed", 502, "GitHub did not close it");
  }
  const where = [s.uid, host, owner, repo, n] as const;
  const saved = await env.DB.batch<{ n: number }>([
    // Like a merge, the staged copy of a scan under way is left to that scan's own closed-item pass.
    env.DB.prepare("DELETE FROM cards WHERE user_id = ? AND host = ? AND owner = ? AND repo = ? AND number = ?").bind(...where),
    env.DB.prepare("INSERT INTO history (user_id, host, owner, repo, number, action) VALUES (?, ?, ?, ?, ?, ?)").bind(...where, reason === "completed" ? "done" : "skip"),
    weekOf(env, s.uid),
  ]);
  return Response.json({ ok: true, week: saved.at(-1)?.results?.[0]?.n });
}

type Readable = { token: string; repo: Repo; n: number; cf: number | null };

/** For the two reads below: finds one of this user's cards and gets a token to read it with, or the answer to refuse
 *  with. Needs fresh repo access and, at that moment, GitHub's word that they may still read the repo. */
async function readable(req: Request, env: Env, s: Session, prOnly: boolean): Promise<Readable | Response> {
  if (req.headers.get("x-sente") !== "1") return refuse("bad_request", 403, "forbidden");
  const { key } = (await req.json().catch(() => ({}))) as { key?: string };
  const m = KEY_RE.exec(key || "");
  if (!m || !isHost(m[1]) || m[1] !== GITHUB) return refuse("bad_request", 400, "bad request");
  const [, host, owner, name, num] = m;
  const n = Number(num);
  const row = await env.DB.prepare(
    `SELECT r.installation_id AS inst, (${FRESH}) AS fresh, p.changed_files AS cf FROM cards c ` +
    "JOIN repos r ON r.user_id = c.user_id AND r.host = c.host AND r.owner = c.owner AND r.name = c.repo " +
    "JOIN installations i ON i.user_id = r.user_id AND i.installation_id = r.installation_id " +
    "LEFT JOIN pr_status p ON p.user_id = c.user_id AND p.host = c.host AND p.owner = c.owner AND p.repo = c.repo AND p.number = c.number " +
    "WHERE c.user_id = ? AND c.host = ? AND c.owner = ? AND c.repo = ? AND c.number = ?" + (prOnly ? " AND c.is_pr = 1" : ""),
  ).bind(s.uid, host, owner, name, n).first<{ inst: number | null; fresh: number; cf: number | null }>();
  if (!row || !row.inst) return gone();
  if (!row.fresh) return refuse("sign_in", 401, "sign in again");
  const repo = { owner, name };
  const token = await installationToken(env.GITHUB_APP_ID, env.GITHUB_APP_PRIVATE_KEY, row.inst);
  // The App can read the whole repo; show its live content only if GitHub says this person still may read it.
  if (!(await canRead(token, repo, s.login))) return refuse("no_read", 403, "you cannot read this repo");
  return { token, repo, n, cf: row.cf };
}

/** The changed files of one of this user's open PRs, read from GitHub when they open its preview. Nothing is saved. */
async function files(req: Request, env: Env, s: Session): Promise<Response> {
  try {
    const c = await readable(req, env, s, true);
    if (c instanceof Response) return c;
    const got = await pullFiles(c.token, c.repo, c.n);
    return Response.json(trimDiff(got.files, c.cf ?? 0, got.more), { headers: { "cache-control": "no-store" } });
  } catch {
    return refuse("no_diff", 502, "GitHub did not give the changes");
  }
}

/** The description of one of this user's cards (PR or issue), read from GitHub when they open it. Nothing is saved
 *  or logged. */
async function description(req: Request, env: Env, s: Session): Promise<Response> {
  try {
    const c = await readable(req, env, s, false);
    if (c instanceof Response) return c;
    return Response.json(trimBody(await issueBody(c.token, c.repo, c.n)), { headers: { "cache-control": "no-store" } });
  } catch {
    return refuse("no_body", 502, "GitHub did not give the description");
  }
}

/** How many more times a pressed Merge asks while GitHub is still working out whether the PR merges. */
const MERGE_ASKS = 2;

/** Merge one PR, only when a signed-in person presses its Merge button (never from the cron or anything else).
 *  Refused unless: the card is this user's open PR, their repo access is fresh, GitHub says right now that they
 *  can write there,
 *  and the PR's head is still the commit the page showed and GitHub says it merges cleanly right now. */
export async function merge(req: Request, env: Env, s: Session, waitMs = 1500): Promise<Response> {
  if (req.headers.get("x-sente") !== "1") return refuse("bad_request", 403, "forbidden");
  const { key, sha } = (await req.json().catch(() => ({}))) as { key?: string; sha?: string };
  const m = KEY_RE.exec(key || "");
  if (!m || !isHost(m[1]) || m[1] !== GITHUB || typeof sha !== "string" || !/^[0-9a-f]{40}$/.test(sha)) return refuse("bad_request", 400, "bad request");
  const [, host, owner, repo, num] = m;
  const n = Number(num);
  const row = await env.DB.prepare(
    `SELECT r.installation_id AS inst, r.can_merge AS can, (${FRESH}) AS fresh, p.head_sha AS shown FROM cards c ` +
    "JOIN repos r ON r.user_id = c.user_id AND r.host = c.host AND r.owner = c.owner AND r.name = c.repo " +
    "JOIN installations i ON i.user_id = r.user_id AND i.installation_id = r.installation_id " +
    "LEFT JOIN pr_status p ON p.user_id = c.user_id AND p.host = c.host AND p.owner = c.owner AND p.repo = c.repo AND p.number = c.number " +
    "WHERE c.user_id = ? AND c.host = ? AND c.owner = ? AND c.repo = ? AND c.number = ? AND c.is_pr = 1",
  ).bind(s.uid, host, owner, repo, n).first<{ inst: number | null; can: number; fresh: number; shown: string | null }>();
  if (!row || !row.inst) return gone();
  if (!row.fresh) return refuse("sign_in", 401, "sign in again");
  if (!row.can) return refuse("no_merge", 403, "you cannot merge in this repo");
  if (row.shown !== sha) return refuse("changed", 409, "this pull request changed; reload the page");
  const token = await installationToken(env.GITHUB_APP_ID, env.GITHUB_APP_PRIVATE_KEY, row.inst);
  const r = { owner, name: repo };
  // The token acts as the App, not as this person, so ask GitHub now whether they still may merge here:
  // the copy from sign-in can be up to ACCESS_DAYS old, and access may have been taken away since.
  if (!(await mergeRole(token, r, s.login))) return refuse("no_merge", 403, "you cannot merge in this repo");
  // Merged or closed on GitHub, but the notice has not reached sente (yet): take the card out here too.
  const dropGone = async () => {
    await env.DB.batch(["cards", "pr_status"].map((t) =>
      env.DB.prepare(`DELETE FROM ${t} WHERE user_id = ? AND host = ? AND owner = ? AND repo = ? AND number = ?`).bind(s.uid, host, owner, repo, n)));
    return gone();
  };
  // Look again on GitHub right before merging: the copy may be up to a few minutes old.
  // Right after another merge into the same branch, GitHub may still be working out whether this one merges.
  // Give it a moment and ask again; every check below then runs on the last answer.
  const working = (p: { mergeable_state?: string }) => (p.mergeable_state || "unknown") === "unknown";
  let pr = await getPull(token, r, n);
  for (let i = 0; i < MERGE_ASKS && pr.state === "open" && pr.head.sha === sha && working(pr); i++) {
    await sleep(waitMs);
    pr = await getPull(token, r, n);
  }
  if (pr.state !== "open") return dropGone();
  if (pr.head.sha !== sha) return refuse("changed", 409, "this pull request changed; reload the page");
  if (working(pr)) return refuse("still_checking", 409, "GitHub is still working out whether this pull request can be merged; try again shortly");
  if (pr.mergeable_state !== "clean") return refuse("not_clean", 409, "GitHub says this pull request cannot be merged cleanly right now");
  // Branch protection and rulesets can name who may merge (admins too), and the App may be let through where
  // this person is not. sente can't read those lists for a person, so it merges nothing on a guarded branch.
  if (await branchGuarded(token, r, pr.base?.ref ?? "")) {
    return refuse("guarded", 403, "this branch has protection rules, so merge it on GitHub instead");
  }
  // Checks and the review bot's verdict can change without a new commit, so read them again too, and merge only
  // if the PR is still in the ready group. The fresh state is saved, so a reload shows why.
  const live = await prState(token, r, n, undefined, pr);
  if (live.head_sha !== sha || groupOf({ ...live } as unknown as PrRow) !== "ready") {
    await env.DB.prepare(PR_STATUS_UPSERT).bind(s.uid, host, owner, repo, n, live.head_sha, live.merge_state, live.checks, live.review, live.review_comments, live.additions, live.deletions, live.changed_files, JSON.stringify(live.reviewers)).run();
    return refuse("not_ready", 409, "checks or the review changed and this pull request is no longer ready; reload the page");
  }
  // The checks above took several requests, and a PR's target branch can be changed in that time (the merge
  // call names only the head commit, not the target). Read the PR once more and merge only if both the head
  // and the target are still the ones checked. This narrows the gap to one request; it cannot close it.
  const base = pr.base?.ref ?? "";
  const again = await getPull(token, r, n);
  if (again.state !== "open") return dropGone();
  if (again.head.sha !== sha || (again.base?.ref ?? "") !== base) {
    return refuse("changed", 409, "this pull request changed; reload the page");
  }
  try {
    await mergePull(token, r, n, sha); // GitHub also refuses if the head moved in between
  } catch (e) {
    return e instanceof Error && e.message.startsWith("GitHub 409") ? refuse("changed", 409, "this pull request changed; reload the page") : refuse("not_merged", 409, "GitHub did not merge it");
  }
  const where = [s.uid, host, owner, repo, n] as const;
  const saved = await env.DB.batch<{ n: number }>([
    env.DB.prepare("DELETE FROM cards WHERE user_id = ? AND host = ? AND owner = ? AND repo = ? AND number = ?").bind(...where),
    // The staged copy of a scan under way is left alone: the scan's own closed-item pass takes the merged PR out
    // and counts it, so the next page is still worked out right.
    env.DB.prepare("DELETE FROM pr_status WHERE user_id = ? AND host = ? AND owner = ? AND repo = ? AND number = ?").bind(...where),
    env.DB.prepare("INSERT INTO history (user_id, host, owner, repo, number, action) VALUES (?, ?, ?, ?, ?, 'merge')").bind(...where),
    weekOf(env, s.uid),
  ]);
  return Response.json({ ok: true, week: saved.at(-1)?.results?.[0]?.n });
}

/** Bring one user's cards closer to GitHub within a request budget.
 *  The repo list is refreshed first. Then repos are read page by page into a staging table, with the next page
 *  saved after each one, so a repo too big for one run continues in the next. Its cards are replaced only once
 *  every page has been read; until then the earlier copy stays. Repos part-way through go first, then the oldest. */
/** One sync at a time per repo: a lease that expires by itself if a run dies. */
async function takeLease(env: Env, uid: number, repo: Repo): Promise<boolean> {
  const r = await env.DB.prepare(
    "UPDATE repos SET lease_until = datetime('now', '+5 minutes') WHERE user_id = ? AND host = ? AND owner = ? AND name = ? " +
    "AND (lease_until IS NULL OR lease_until < datetime('now'))",
  ).bind(uid, GITHUB, repo.owner, repo.name).run();
  const res = r as unknown as { meta?: { changes?: number }; changes?: number };
  return (res.meta?.changes ?? res.changes ?? 0) > 0;
}

/** Login stores, per user, the installations they can see and the repos they can reach through each; sync works
 *  only within that list (and drops repos that left an installation). The list is refreshed at every login and is
 *  trusted for ACCESS_DAYS per installation; after that the installation is not synced or shown until the user signs in again. */
const ACCESS_DAYS = 7;
// SQL: an installation (alias i) whose repo access was read in full at a recent login.
const FRESH = `i.checked_at IS NOT NULL AND i.checked_at >= datetime('now', '-${ACCESS_DAYS} days')`;

/** True when the user has installations but none was checked recently enough to trust. */
async function needsSignIn(env: Env, uid: number): Promise<boolean> {
  const r = await env.DB.prepare(`SELECT COUNT(*) AS n, SUM(${FRESH}) AS fresh FROM installations i WHERE i.user_id = ?`).bind(uid).first<{ n: number; fresh: number | null }>();
  return !!r && r.n > 0 && !r.fresh;
}

/** Save what login found: the user's installations and, for each one read in full, the repos they can reach. */
export async function saveAccess(env: Env, uid: number, installations: Access[]): Promise<void> {
  const stmts: D1PreparedStatement[] = [];
  const drop = (owner: string, name: string) => {
    stmts.push(env.DB.prepare("DELETE FROM cards WHERE user_id = ? AND host = ? AND owner = ? AND repo = ?").bind(uid, GITHUB, owner, name));
    stmts.push(env.DB.prepare("DELETE FROM cards_stage WHERE user_id = ? AND host = ? AND owner = ? AND repo = ?").bind(uid, GITHUB, owner, name));
    stmts.push(env.DB.prepare("DELETE FROM pr_status WHERE user_id = ? AND host = ? AND owner = ? AND repo = ?").bind(uid, GITHUB, owner, name));
    stmts.push(env.DB.prepare("DELETE FROM repos WHERE user_id = ? AND host = ? AND owner = ? AND name = ?").bind(uid, GITHUB, owner, name));
  };
  const ids = new Set(installations.map((i) => i.id));
  const have = await env.DB.prepare("SELECT owner, name, installation_id FROM repos WHERE user_id = ? AND host = ?").bind(uid, GITHUB).all<Repo & { installation_id: number | null }>();
  const keep = new Map<number, Set<string>>();
  for (const i of installations) if (i.repos) keep.set(i.id, new Set(i.repos.map((r) => `${r.owner}/${r.name}`)));
  for (const r of have.results) {
    const inst = r.installation_id;
    if (inst === null || !ids.has(inst)) { drop(r.owner, r.name); continue; } // the installation is gone
    const k = keep.get(inst);
    if (k && !k.has(`${r.owner}/${r.name}`)) drop(r.owner, r.name); // no longer reachable for this person
  }
  const known = await env.DB.prepare("SELECT installation_id FROM installations WHERE user_id = ?").bind(uid).all<{ installation_id: number }>();
  for (const k of known.results) {
    if (!ids.has(k.installation_id)) stmts.push(env.DB.prepare("DELETE FROM installations WHERE user_id = ? AND installation_id = ?").bind(uid, k.installation_id));
  }
  for (const i of installations) {
    // Only an installation whose repo list was read in full gets a new check time; one that could not be read
    // keeps its old time, so its old permissions still run out after ACCESS_DAYS.
    stmts.push(env.DB.prepare(
      "INSERT INTO installations (user_id, installation_id, checked_at) VALUES (?, ?, CASE WHEN ? THEN datetime('now') END) " +
      "ON CONFLICT(user_id, installation_id) DO UPDATE SET checked_at = COALESCE(excluded.checked_at, installations.checked_at)",
    ).bind(uid, i.id, i.repos ? 1 : 0));
    for (const r of i.repos ?? []) {
      stmts.push(env.DB.prepare(
        "INSERT INTO repos (user_id, host, owner, name, installation_id, can_write, can_merge) VALUES (?, ?, ?, ?, ?, ?, ?) " +
        "ON CONFLICT(user_id, host, owner, name) DO UPDATE SET installation_id = excluded.installation_id, can_write = excluded.can_write, can_merge = excluded.can_merge",
      ).bind(uid, GITHUB, r.owner, r.name, i.id, r.canWrite ? 1 : 0, r.canMerge ? 1 : 0));
    }
  }
  await env.DB.batch(stmts);
}

export async function syncUser(rawEnv: Env, uid: number, budget: Budget, dbBudget: Budget = dbBudgetOf(rawEnv), prMinutes = PR_STATE_MINUTES, waitMs = 2000): Promise<{ synced: number; done: boolean }> {
  const env = { ...rawEnv, DB: meteredDB(rawEnv.DB, dbBudget) };
  let synced = 0;
  const unsettled: Unsettled[] = [];
  try {
    // Moves this user to the back of the cron's queue, even when there are no repos.
    await env.DB.prepare("UPDATE users SET sync_tried_at = datetime('now') WHERE id = ?").bind(uid).run();
    // Trusted installations only, the one tried longest ago first, so every installation gets a turn across runs.
    const insts = await env.DB.prepare(
      `SELECT installation_id FROM installations i WHERE i.user_id = ? AND ${FRESH} ORDER BY i.sync_tried_at IS NOT NULL, i.sync_tried_at, i.installation_id`,
    ).bind(uid).all<{ installation_id: number }>();
    for (const { installation_id: inst } of insts.results) {
      await env.DB.prepare("UPDATE installations SET sync_tried_at = datetime('now') WHERE user_id = ? AND installation_id = ?").bind(uid, inst).run();
      const token = await installationToken(env.GITHUB_APP_ID, env.GITHUB_APP_PRIVATE_KEY, inst, budget);
      await dropLeftRepos(env, uid, inst, await installationRepos(token, budget));
      // PR states get up to half of what is left, so they move forward even when cards take the rest.
      unsettled.push(...await refreshPrStates(env, uid, token, inst, budget, Math.floor(budget.left / 2), prMinutes));
      const order = await env.DB.prepare(
        "SELECT owner, name, scan_started_at, next_page FROM repos WHERE user_id = ? AND host = ? AND installation_id = ? ORDER BY scan_started_at IS NULL, synced_at IS NOT NULL, synced_at",
      ).bind(uid, GITHUB, inst).all<Repo & { scan_started_at: string | null; next_page: number | null }>();
      for (const repo of order.results) {
        if (!(await takeLease(env, uid, repo))) continue; // another sync is on this repo now
        try {
          await syncRepo(env, uid, token, repo, repo.scan_started_at, repo.next_page ?? 1, budget);
          synced++;
        } finally {
          // Raw handle: the release must run even when the sync's own allowance is used up.
          await rawEnv.DB.prepare("UPDATE repos SET lease_until = NULL WHERE user_id = ? AND host = ? AND owner = ? AND name = ?").bind(uid, GITHUB, repo.owner, repo.name).run();
        }
      }
    }
    // Last, so GitHub has had the whole run to work these out. A run that used up its budget never gets here.
    if (unsettled.length && budget.left > 0 && dbBudget.left > 0) await askAgain(env, uid, unsettled, budget, waitMs);
    return { synced, done: true };
  } catch (e) {
    if (e instanceof BudgetExhausted) return { synced, done: false };
    throw e;
  }
}

const CARD_COLS = "user_id, host, owner, repo, number, is_pr, title, url, labels, kind, created_at, assignees";
/** On a card that is already there, change it only when something differs: D1 counts every written row against a
 *  daily limit on the free plan, and most cards are the same from one sync to the next. */
const CARD_ON_CONFLICT =
  "ON CONFLICT(user_id, host, owner, repo, number) DO UPDATE SET is_pr = excluded.is_pr, title = excluded.title, url = excluded.url, " +
  "labels = excluded.labels, kind = excluded.kind, created_at = excluded.created_at, assignees = excluded.assignees " +
  "WHERE cards.is_pr IS NOT excluded.is_pr OR cards.title IS NOT excluded.title OR cards.url IS NOT excluded.url " +
  "OR cards.labels IS NOT excluded.labels OR cards.kind IS NOT excluded.kind OR cards.created_at IS NOT excluded.created_at " +
  "OR cards.assignees IS NOT excluded.assignees";
/** Save one PR's state in place. INSERT OR REPLACE deletes and inserts, which D1 counts as more written rows,
 *  and this runs for every open PR every few minutes. */
const PR_STATUS_UPSERT =
  "INSERT INTO pr_status (user_id, host, owner, repo, number, head_sha, merge_state, checks, review, review_comments, additions, deletions, changed_files, reviewers, checked_at) " +
  // Nothing for someone who deleted their data while GitHub was being read; others in the same batch are still saved.
  "SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now') WHERE EXISTS (SELECT 1 FROM users WHERE id = ?1) " +
  "ON CONFLICT(user_id, host, owner, repo, number) DO UPDATE SET head_sha = excluded.head_sha, merge_state = excluded.merge_state, " +
  "checks = excluded.checks, review = excluded.review, review_comments = excluded.review_comments, additions = excluded.additions, " +
  "deletions = excluded.deletions, changed_files = excluded.changed_files, reviewers = excluded.reviewers, checked_at = excluded.checked_at";

async function syncRepo(env: Env, uid: number, token: string, repo: Repo, scanStartedAt: string | null, nextPage: number, budget: Budget): Promise<void> {
  const where = [uid, GITHUB, repo.owner, repo.name] as const;
  let started = scanStartedAt;
  let page = 1;
  if (!started) {
    // A fresh scan. Note when it started, so closures after that can be taken out before the swap.
    // It is saved only once the repo turns out to need more than one page (below).
    started = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  } else {
    // Resuming. Items are read oldest first. Staged items that closed since the scan started moved the rest of
    // the list up by that many, so step back far enough to cover them; a reopened older item only moves it down,
    // which re-reads rows (INSERT OR REPLACE keeps one). The page always moves forward from here, so a scan ends.
    await dropClosed(env, uid, token, repo, started, budget);
    const shift = (await env.DB.prepare("SELECT closed_shift FROM repos WHERE user_id = ? AND host = ? AND owner = ? AND name = ?").bind(...where).first<{ closed_shift: number }>())?.closed_shift ?? 0;
    page = Math.max(1, Math.floor(((nextPage - 1) * PAGE - shift) / PAGE) + 1);
  }
  for (;; page++) {
    const items = await issuesPage(token, repo, page, budget); // throws BudgetExhausted; staged rows and next_page stay
    if (!scanStartedAt && page === 1 && items.length < PAGE) {
      // The whole repo came in one page, read in one go, so there is nothing to stage: write the changes straight
      // into the cards. Staging would write and delete every card again on every sync.
      const cards = items.map((i) => toCard(repo, i));
      await env.DB.batch([
        ...cards.map((c) => env.DB.prepare(`INSERT INTO cards (${CARD_COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ${CARD_ON_CONFLICT}`)
          .bind(uid, c.host, c.owner, c.repo, c.number, c.is_pr ? 1 : 0, c.title, c.url, JSON.stringify(c.labels), c.kind, c.created_at, JSON.stringify(c.assignees))),
        env.DB.prepare("DELETE FROM cards WHERE user_id = ?1 AND host = ?2 AND owner = ?3 AND repo = ?4 AND number NOT IN (SELECT value FROM json_each(?5))")
          .bind(...where, JSON.stringify(cards.map((c) => c.number))),
        env.DB.prepare("DELETE FROM pr_status WHERE user_id = ?1 AND host = ?2 AND owner = ?3 AND repo = ?4 AND number NOT IN (SELECT number FROM cards WHERE user_id = ?1 AND host = ?2 AND owner = ?3 AND repo = ?4)").bind(...where),
        env.DB.prepare("UPDATE repos SET synced_at = datetime('now'), scan_started_at = NULL, next_page = NULL, closed_shift = 0 WHERE user_id = ? AND host = ? AND owner = ? AND name = ?").bind(...where),
      ]);
      return;
    }
    if (!scanStartedAt && page === 1) {
      // A fresh scan of a repo with more than one page: start a clean staged copy and save where the scan is.
      await env.DB.batch([
        env.DB.prepare("DELETE FROM cards_stage WHERE user_id = ? AND host = ? AND owner = ? AND repo = ?").bind(...where),
        env.DB.prepare("UPDATE repos SET scan_started_at = ?, next_page = 1 WHERE user_id = ? AND host = ? AND owner = ? AND name = ?").bind(started, ...where),
      ]);
    }
    const stmts = items.map((i) => {
      const c = toCard(repo, i);
      return env.DB.prepare("INSERT OR REPLACE INTO cards_stage (user_id, host, owner, repo, number, is_pr, title, url, labels, kind, created_at, assignees) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(uid, c.host, c.owner, c.repo, c.number, c.is_pr ? 1 : 0, c.title, c.url, JSON.stringify(c.labels), c.kind, c.created_at, JSON.stringify(c.assignees));
    });
    if (items.length === PAGE) {
      stmts.push(env.DB.prepare("UPDATE repos SET next_page = ?, closed_shift = 0 WHERE user_id = ? AND host = ? AND owner = ? AND name = ?").bind(page + 1, ...where));
      await env.DB.batch(stmts);
      continue;
    }
    // Last page. Take out anything that closed while the scan ran, then swap the staged copy in, all at once.
    // (An open item skipped because another closed mid-run is picked up by the next scan.)
    if (stmts.length) await env.DB.batch(stmts);
    await dropClosed(env, uid, token, repo, started, budget);
    await env.DB.batch([
      // Only what changed is written: cards that are gone, then new or changed ones.
      env.DB.prepare("DELETE FROM cards WHERE user_id = ?1 AND host = ?2 AND owner = ?3 AND repo = ?4 " +
        "AND number NOT IN (SELECT number FROM cards_stage WHERE user_id = ?1 AND host = ?2 AND owner = ?3 AND repo = ?4)").bind(...where),
      env.DB.prepare(`INSERT INTO cards (${CARD_COLS}) SELECT ${CARD_COLS} FROM cards_stage WHERE user_id = ? AND host = ? AND owner = ? AND repo = ? ${CARD_ON_CONFLICT}`).bind(...where),
      env.DB.prepare("DELETE FROM cards_stage WHERE user_id = ? AND host = ? AND owner = ? AND repo = ?").bind(...where),
      // States of PRs that are no longer open go with their cards.
      env.DB.prepare("DELETE FROM pr_status WHERE user_id = ?1 AND host = ?2 AND owner = ?3 AND repo = ?4 AND number NOT IN (SELECT number FROM cards WHERE user_id = ?1 AND host = ?2 AND owner = ?3 AND repo = ?4)").bind(...where),
      env.DB.prepare("UPDATE repos SET synced_at = datetime('now'), scan_started_at = NULL, next_page = NULL, closed_shift = 0 WHERE user_id = ? AND host = ? AND owner = ? AND name = ?").bind(...where),
    ]);
    return;
  }
}

/** Take items closed since `since` out of the staged copy, one page at a time. Each page's deletions and its
 *  progress are saved together: scan_started_at moves up to the last item's update time, and closed_shift counts the
 *  staged rows taken out, so many closures are worked through across runs instead of starting over each time.
 *  Returns only when every closure has been handled; otherwise it throws BudgetExhausted and the swap waits. */
async function dropClosed(env: Env, uid: number, token: string, repo: Repo, since: string, budget: Budget): Promise<void> {
  const where = [uid, GITHUB, repo.owner, repo.name] as const;
  let mark = since;
  // Usually page 1, because the mark moves instead. Only when a whole page shares the mark's second (a bulk close)
  // can the mark not move, and then the next page of that same second is read.
  let page = 1;
  for (;;) {
    const items = await closedPage(token, repo, mark, page, budget);
    const fresh = items.filter((i) => (i.updated_at ?? mark) >= mark);
    if (!fresh.length) return;
    const last = fresh[fresh.length - 1].updated_at ?? mark;
    const numbers = JSON.stringify(fresh.map((i) => i.number));
    const staged = "user_id = ?1 AND host = ?2 AND owner = ?3 AND repo = ?4 AND number IN (SELECT value FROM json_each(?5))";
    await env.DB.batch([
      // Counted before the rows go, in the same transaction, so neither can be saved without the other.
      env.DB.prepare(`UPDATE repos SET scan_started_at = ?6, closed_shift = closed_shift + (SELECT COUNT(*) FROM cards_stage WHERE ${staged}) ` +
        "WHERE user_id = ?1 AND host = ?2 AND owner = ?3 AND name = ?4").bind(...where, numbers, last),
      env.DB.prepare(`DELETE FROM cards_stage WHERE ${staged}`).bind(...where, numbers),
    ]);
    if (items.length < PAGE) return;
    page = last === mark ? page + 1 : 1;
    mark = last;
  }
}

/** How long a PR's state is trusted before it is read again. */
const PR_STATE_MINUTES = 10;
const PR_STATE_COST = 5; // requests per PR: the PR, check runs, commit statuses, reviews, the bot's comments

/** Read the state of open PRs whose copy is missing or older than `minutes`, oldest first, using at most
 *  `max` requests. States are written once at the end; a run cut short still saves what it read.
 *  Returns the PRs whose merge state GitHub had not worked out yet, for the end of the run. */
async function refreshPrStates(env: Env, uid: number, token: string, inst: number, budget: Budget, max: number, minutes: number): Promise<Unsettled[]> {
  const n = Math.floor(Math.min(max, budget.left) / PR_STATE_COST);
  const unsettled: Unsettled[] = [];
  if (n <= 0) return unsettled;
  const due = await env.DB.prepare(
    "SELECT c.owner, c.repo, c.number FROM cards c " +
    "JOIN repos r ON r.user_id = c.user_id AND r.host = c.host AND r.owner = c.owner AND r.name = c.repo " +
    "LEFT JOIN pr_status p ON p.user_id = c.user_id AND p.host = c.host AND p.owner = c.owner AND p.repo = c.repo AND p.number = c.number " +
    `WHERE c.user_id = ? AND c.host = ? AND c.is_pr = 1 AND r.installation_id = ? AND (p.checked_at IS NULL OR p.checked_at < datetime('now', '-${minutes} minutes')) ` +
    "ORDER BY p.checked_at IS NOT NULL, p.checked_at LIMIT ?",
  ).bind(uid, GITHUB, inst, n).all<{ owner: string; repo: string; number: number }>();
  const stmts: D1PreparedStatement[] = [];
  try {
    for (const c of due.results) {
      let st: PrState;
      try {
        st = await prState(token, { owner: c.owner, name: c.repo }, c.number, budget);
      } catch (e) {
        if (e instanceof BudgetExhausted) throw e;
        // One PR that cannot be read (for example, an installation that has not yet approved a new permission)
        // must not stop the rest, or the card sync after it. Its row says it could not be read, which keeps it
        // out of the ready group, and it is tried again after PR_STATE_MINUTES like any other.
        st = { head_sha: "", merge_state: "unreadable", checks: "none", review: "none", review_comments: 0, additions: 0, deletions: 0, changed_files: 0, reviewers: [] };
      }
      if (st.merge_state === "unknown") unsettled.push({ token, repo: { owner: c.owner, name: c.repo }, number: c.number, sha: st.head_sha });
      stmts.push(env.DB.prepare(PR_STATUS_UPSERT).bind(uid, GITHUB, c.owner, c.repo, c.number, st.head_sha, st.merge_state, st.checks, st.review, st.review_comments, st.additions, st.deletions, st.changed_files, JSON.stringify(st.reviewers)));
    }
  } finally {
    if (stmts.length) await env.DB.batch(stmts);
  }
  return unsettled;
}

/** A PR read while GitHub was still working out whether it merges. */
type Unsettled = { token: string; repo: Repo; number: number; sha: string };

/** Ask once more, after a short wait, about PRs whose merge state was still unknown. One request each, for as long
 *  as the budget lasts; the rest keep the state already saved and are read again by a later sync. */
async function askAgain(env: Env, uid: number, prs: Unsettled[], budget: Budget, waitMs: number): Promise<void> {
  await sleep(waitMs);
  const stmts: D1PreparedStatement[] = [];
  for (const p of prs) {
    if (budget.left <= 0) break;
    try {
      const pr = await getPull(p.token, p.repo, p.number, budget);
      const state = pr.mergeable_state || "unknown";
      if (pr.head.sha !== p.sha || state === "unknown") continue;
      // Only over the row this run saved: a webhook may have written a newer one meanwhile.
      stmts.push(env.DB.prepare(
        "UPDATE pr_status SET merge_state = ? WHERE user_id = ? AND host = ? AND owner = ? AND repo = ? AND number = ? AND head_sha = ? AND merge_state = 'unknown'",
      ).bind(state, uid, GITHUB, p.repo.owner, p.repo.name, p.number, p.sha));
    } catch { /* one PR that cannot be read does not stop the others */ }
  }
  if (stmts.length) await env.DB.batch(stmts);
}

/** Bring the cards a webhook event is about up to date, for every allowed user who has that repo through that
 *  installation and whose access was checked at a recent login; an event for anyone else is dropped unsaved.
 *  An issue or PR is written from the event itself. A PR's checks, review and merge state are read from GitHub,
 *  once for all users. Events can come late or out of order, or not at all: the 10-minute sync puts that right. */
export async function applyChange(env: Env, ch: Change, waitMs = 3000): Promise<void> {
  const { owner, name } = ch.repo;
  const found = await env.DB.prepare(
    "SELECT u.id, u.login FROM repos r JOIN users u ON u.id = r.user_id " +
    "JOIN installations i ON i.user_id = r.user_id AND i.installation_id = r.installation_id " +
    `WHERE r.host = ? AND r.owner = ? AND r.name = ? AND r.installation_id = ? AND ${FRESH}`,
  ).bind(GITHUB, owner, name, ch.inst).all<{ id: number; login: string }>();
  const uids = found.results.filter((u) => isAllowed(env.ALLOWED_LOGINS, u.login)).map((u) => u.id);
  if (!uids.length) return;

  if (ch.item) {
    const c = toCard(ch.repo, ch.item.issue);
    const n = c.number, labels = JSON.stringify(c.labels), assignees = JSON.stringify(c.assignees);
    await env.DB.batch(uids.flatMap((uid) => ch.item!.open
      ? [
        // Nothing for someone who deleted their data just now; the others in this batch are still saved.
        env.DB.prepare(`INSERT INTO cards (${CARD_COLS}) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM users WHERE id = ?1) ${CARD_ON_CONFLICT}`)
          .bind(uid, c.host, owner, name, n, c.is_pr ? 1 : 0, c.title, c.url, labels, c.kind, c.created_at, assignees),
        // A scan under way may have staged the card as it was; keep the change there too so the swap does not undo it.
        env.DB.prepare("UPDATE cards_stage SET title = ?, labels = ?, kind = ?, assignees = ? WHERE user_id = ? AND host = ? AND owner = ? AND repo = ? AND number = ?")
          .bind(c.title, labels, c.kind, assignees, uid, c.host, owner, name, n),
      ]
      : [
        // Like a merge, the staged copy is left to the scan's own closed-item pass.
        env.DB.prepare("DELETE FROM cards WHERE user_id = ? AND host = ? AND owner = ? AND repo = ? AND number = ?").bind(uid, c.host, owner, name, n),
        env.DB.prepare("DELETE FROM pr_status WHERE user_id = ? AND host = ? AND owner = ? AND repo = ? AND number = ?").bind(uid, c.host, owner, name, n),
      ]));
  }
  if (!ch.prs.length && !ch.sha) return;

  // Only PRs that are on someone's page, and for an event about a commit, only while it is still the PR's head.
  const rows = await env.DB.prepare(
    "SELECT c.user_id AS uid, c.number FROM cards c LEFT JOIN pr_status p ON p.user_id = c.user_id AND p.host = c.host AND p.owner = c.owner AND p.repo = c.repo AND p.number = c.number " +
    "WHERE c.user_id IN (SELECT value FROM json_each(?1)) AND c.host = ?2 AND c.owner = ?3 AND c.repo = ?4 AND c.is_pr = 1 " +
    "AND (c.number IN (SELECT value FROM json_each(?5)) OR p.head_sha = ?6)",
  ).bind(JSON.stringify(uids), GITHUB, owner, name, JSON.stringify(ch.prs), ch.sha ?? null).all<{ uid: number; number: number }>();
  if (!rows.results.length) return;
  const budget = budgetOf(env);
  const token = await installationToken(env.GITHUB_APP_ID, env.GITHUB_APP_PRIVATE_KEY, ch.inst, budget);
  for (const n of new Set(rows.results.map((r) => r.number))) {
    let st: PrState;
    try {
      st = await prState(token, ch.repo, n, budget);
      if (st.merge_state === "unknown") {
        // GitHub works out whether a PR merges only once asked. Ask again shortly, or it stays unknown until the next sync.
        await sleep(waitMs);
        const again = await getPull(token, ch.repo, n, budget);
        if (again.head.sha === st.head_sha) st.merge_state = again.mergeable_state || "unknown";
      }
    } catch (e) {
      if (e instanceof BudgetExhausted) return; // the sync reads the rest
      continue;
    }
    await env.DB.batch(rows.results.filter((r) => r.number === n).map((r) => env.DB.prepare(PR_STATUS_UPSERT)
      .bind(r.uid, GITHUB, owner, name, n, st.head_sha, st.merge_state, st.checks, st.review, st.review_comments, st.additions, st.deletions, st.changed_files, JSON.stringify(st.reviewers))));
  }
}

/** Drop repos (and their cards) that were removed from an installation since the user's last login. */
async function dropLeftRepos(env: Env, uid: number, inst: number, repos: Repo[]): Promise<void> {
  const still = new Set(repos.map((r) => `${r.owner}/${r.name}`));
  const have = await env.DB.prepare("SELECT owner, name FROM repos WHERE user_id = ? AND host = ? AND installation_id = ?").bind(uid, GITHUB, inst).all<Repo>();
  const stmts: D1PreparedStatement[] = [];
  for (const r of have.results) {
    if (still.has(`${r.owner}/${r.name}`)) continue;
    stmts.push(env.DB.prepare("DELETE FROM cards WHERE user_id = ? AND host = ? AND owner = ? AND repo = ?").bind(uid, GITHUB, r.owner, r.name));
    stmts.push(env.DB.prepare("DELETE FROM cards_stage WHERE user_id = ? AND host = ? AND owner = ? AND repo = ?").bind(uid, GITHUB, r.owner, r.name));
    stmts.push(env.DB.prepare("DELETE FROM pr_status WHERE user_id = ? AND host = ? AND owner = ? AND repo = ?").bind(uid, GITHUB, r.owner, r.name));
    stmts.push(env.DB.prepare("DELETE FROM repos WHERE user_id = ? AND host = ? AND owner = ? AND name = ?").bind(uid, GITHUB, r.owner, r.name));
  }
  if (stmts.length) await env.DB.batch(stmts);
}

/** Forget a user's copied cards and repos, for when no supported installation is left. */
async function forgetCards(env: Env, uid: number): Promise<void> {
  await env.DB.batch([
    // GitHub's copies only: installations belong to GitHub, and cards from another host would not depend on them.
    env.DB.prepare("DELETE FROM cards WHERE user_id = ? AND host = ?").bind(uid, GITHUB),
    env.DB.prepare("DELETE FROM cards_stage WHERE user_id = ? AND host = ?").bind(uid, GITHUB),
    env.DB.prepare("DELETE FROM pr_status WHERE user_id = ? AND host = ?").bind(uid, GITHUB),
    env.DB.prepare("DELETE FROM repos WHERE user_id = ? AND host = ?").bind(uid, GITHUB),
    env.DB.prepare("DELETE FROM installations WHERE user_id = ?").bind(uid),
  ]);
}

/** Whether the person a session names is still here and has not deleted their data since it was signed. Signing in
 *  again after a deletion makes a new row, so a session older than the row is from before it (5 seconds are left for
 *  clocks that differ). A session without a signing time is only checked for the row. */
async function stillHere(env: Env, s: Session): Promise<boolean> {
  return !!(await env.DB.prepare("SELECT 1 AS n FROM users WHERE id = ? AND created_at <= datetime(?, 'unixepoch')")
    .bind(s.uid, Math.ceil((s.iat ?? s.exp) / 1000) + 5).first());
}

/** Every table with a user_id. oauth_clients is not about a person, so it stays. */
const USER_TABLES = ["cards", "cards_stage", "pr_status", "scores", "history", "extra_cards", "repos", "installations"];

/** Delete everything sente keeps about one person, all or nothing. Nothing on GitHub is touched. The users row goes
 *  too, and every other table refers to it, so a sync or webhook still running cannot save rows for them afterwards. */
async function deleteUser(env: Env, uid: number): Promise<void> {
  await env.DB.batch([
    ...forgetAi(env.DB, uid),
    ...USER_TABLES.map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE user_id = ?`).bind(uid)),
    env.DB.prepare("DELETE FROM users WHERE id = ?").bind(uid),
  ]);
}

/** The page that asks first (GET), and the deletion itself (POST), which needs that page's form token. */
async function deleteAccount(req: Request, env: Env, s: Session | null): Promise<Response> {
  if (!s) return errorHtml(req, "sign_in", 401, true);
  const key = await formToken(env.SESSION_SECRET, s.uid, "delete");
  if (req.method === "GET") return html(langOf(req), deletePage(langOf(req), s.login, key), themeOf(req));
  if (!sameString(new URLSearchParams(await req.text()).get("form") ?? "", key)) return errorHtml(req, "expired", 400);
  await deleteUser(env, s.uid);
  return new Response(null, { status: 303, headers: { location: "/account/deleted", "set-cookie": setCookie("sente", "", 0) } });
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === "GET" && url.pathname === "/lang") {
      // A saved language choice only; anything else keeps the current one.
      const to = url.searchParams.get("to");
      const h: Record<string, string> = { location: "/" };
      if (isLang(to)) h["set-cookie"] = setCookie("sente_lang", to, 365 * 86_400);
      return new Response(null, { status: 302, headers: h });
    }
    if (req.method === "GET" && url.pathname === "/theme") {
      const to = url.searchParams.get("to");
      const h: Record<string, string> = { location: "/" };
      if (isTheme(to)) h["set-cookie"] = setCookie("sente_theme", to, 365 * 86_400);
      return new Response(null, { status: 302, headers: h });
    }
    if (req.method === "GET" && url.pathname === "/app.js") return new Response(APP_JS, { headers: { "content-type": "text/javascript" } });
    if (req.method === "GET" && url.pathname === "/health") return Response.json({ ok: true });
    if (env.PREVIEW === "1") return preview(req, env, url.pathname);

    // A session of someone no longer on ALLOWED_LOGINS, or from before they deleted their data, counts as signed out.
    const read = await readSession(env.SESSION_SECRET, cookie(req, "sente"));
    const s = read && isAllowed(env.ALLOWED_LOGINS, read.login) && (await stillHere(env, read)) ? read : null;

    if (req.method === "GET" && url.pathname === "/") return home(env, s, langOf(req), themeOf(req));

    // Letting the person's AI read their cards: OAuth and the MCP endpoint (src/ai.ts).
    const ai = await aiRoute(req, env, url, {
      session: s, lang: langOf(req), page: (body, formAction) => html(langOf(req), body, themeOf(req), formAction), error: (code, status, signIn) => errorHtml(req, code, status, signIn),
      needsSignIn: (uid) => needsSignIn(env, uid), prRows: (uid) => prRows(env, uid), cardsOf: (uid) => cardsOf(env, uid), hiddenRepos: (uid) => hiddenRepos(env, uid),
    });
    if (ai) return ai;

    if (req.method === "GET" && url.pathname === "/auth/login") {
      const state = crypto.randomUUID();
      const to = `https://github.com/login/oauth/authorize?client_id=${encodeURIComponent(env.GITHUB_CLIENT_ID)}&state=${state}`;
      const h = new Headers({ location: to });
      h.append("set-cookie", setCookie("sente_state", state, 600));
      // Come back to the AI's connect page after signing in, if that is where the person started.
      const next = url.searchParams.get("next");
      h.append("set-cookie", setCookie("sente_next", nextOk(next) ? encodeURIComponent(next) : "", nextOk(next) ? 600 : 0));
      return new Response(null, { status: 302, headers: h });
    }
    if (req.method === "GET" && url.pathname === "/auth/callback") {
      const state = url.searchParams.get("state");
      // Signing in ends here: what was kept for it is cleared, and the page offers to start again.
      const stop = (code: ErrorCode, status: number) => {
        const r = errorHtml(req, code, status, true);
        for (const c of ["sente_state", "sente_next"]) r.headers.append("set-cookie", setCookie(c, "", 0));
        return r;
      };
      if (!state || state !== cookie(req, "sente_state")) return stop("bad_state", 400);
      if (url.searchParams.get("error") === "access_denied") return stop("sign_in_stopped", 400);
      const code = url.searchParams.get("code");
      if (!code || url.searchParams.has("error")) return stop("sign_in_failed", 400);
      let u: Awaited<ReturnType<typeof loginUser>>;
      try {
        u = await loginUser(env.GITHUB_CLIENT_ID, env.GITHUB_CLIENT_SECRET, code, budgetOf(env));
      } catch (e) {
        console.error("sign-in", e instanceof Error ? e.message : "failed");
        return stop("sign_in_failed", 502);
      }
      // Refused before anything about this person is saved.
      if (!isAllowed(env.ALLOWED_LOGINS, u.login)) return stop("not_allowed", 403);
      await env.DB.prepare("INSERT INTO users (id, login) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET login = excluded.login").bind(u.id, u.login).run();
      if (u.installations.length) await saveAccess(env, u.id, u.installations);
      else await forgetCards(env, u.id);
      // Sign-in finishes without waiting for GitHub. A first slice of the sync runs after the response,
      // within what is left of this invocation's budget (sign-in itself made u.requests requests); the cron does the rest.
      if (u.installations.length) ctx.waitUntil(syncUser(env, u.id, budgetOf(env, u.requests), dbBudgetOf(env, 4)).catch(() => undefined));
      const v = await signSession(env.SESSION_SECRET, { uid: u.id, login: u.login, exp: Date.now() + ACCESS_DAYS * DAY, iat: Date.now() });
      let next: string | null = null;
      try { next = decodeURIComponent(cookie(req, "sente_next") || ""); } catch { /* not ours */ }
      const h = new Headers({ location: nextOk(next) ? next : "/" });
      h.append("set-cookie", setCookie("sente", v, ACCESS_DAYS * 86_400));
      h.append("set-cookie", setCookie("sente_state", "", 0));
      h.append("set-cookie", setCookie("sente_next", "", 0));
      return new Response(null, { status: 302, headers: h });
    }
    if (url.pathname === "/account/delete" && (req.method === "GET" || req.method === "POST")) return deleteAccount(req, env, s);
    if (req.method === "GET" && url.pathname === "/account/deleted") return html(langOf(req), deletedPage(langOf(req)), themeOf(req));
    if (req.method === "GET" && url.pathname === "/auth/logout") {
      return new Response(null, { status: 302, headers: { location: "/", "set-cookie": setCookie("sente", "", 0) } });
    }

    if (req.method === "GET" && url.pathname === "/api/rev") {
      if (!s) return refuse("sign_in", 401, "sign in first");
      return Response.json({ rev: await revOf(env, s.uid) }, { headers: { "cache-control": "no-store" } });
    }
    if (req.method === "POST" && url.pathname === "/api/refresh") {
      if (!s) return refuse("sign_in", 401, "sign in first");
      return refresh(req, env, s);
    }
    if (req.method === "POST" && url.pathname === "/api/mark") {
      if (!s) return refuse("sign_in", 401, "sign in first");
      return mark(req, env, s);
    }
    if (req.method === "POST" && url.pathname === "/api/mode") {
      if (!s) return refuse("sign_in", 401, "sign in first");
      return moveMode(req, env, s);
    }
    if (req.method === "POST" && url.pathname === "/api/repo") {
      if (!s) return refuse("sign_in", 401, "sign in first");
      return hideRepo(req, env, s);
    }
    if (req.method === "POST" && url.pathname === "/api/close") {
      if (!s) return refuse("sign_in", 401, "sign in first");
      return close(req, env, s);
    }
    if (req.method === "POST" && url.pathname === "/api/files") {
      if (!s) return refuse("sign_in", 401, "sign in first");
      return files(req, env, s);
    }
    if (req.method === "POST" && url.pathname === "/api/body") {
      if (!s) return refuse("sign_in", 401, "sign in first");
      return description(req, env, s);
    }
    if (req.method === "POST" && url.pathname === "/api/merge") {
      if (!s) return refuse("sign_in", 401, "sign in first");
      return merge(req, env, s);
    }

    if (req.method === "POST" && url.pathname === "/webhook") {
      const body = await req.text();
      if (!(await verifyWebhook(env.GITHUB_WEBHOOK_SECRET, body, req.headers.get("x-hub-signature-256")))) {
        return new Response("bad signature", { status: 401 });
      }
      let ch: Change | null = null;
      try { ch = readEvent(req.headers.get("x-github-event"), JSON.parse(body)); } catch { /* not JSON: nothing to do */ }
      // GitHub waits 10 seconds at most, so answer now and work after. A failure is left to the next sync.
      if (ch) ctx.waitUntil(applyChange(env, ch).catch((e) => console.error("webhook", e instanceof Error ? e.message : "failed")));
      return new Response(null, { status: 204 });
    }
    return req.method === "GET" ? errorHtml(req, "not_found", 404) : new Response("not found", { status: 404 });
  },

  async scheduled(_ctrl: ScheduledController, env: Env): Promise<void> {
    if (env.PREVIEW === "1") return; // made-up cards are not on GitHub
    // One budget for the whole run; users whose copy is oldest go first, so everyone moves forward over runs.
    const budget = budgetOf(env);
    // Once an hour, clear expired AI codes and connections first (one batch).
    const sweep = new Date().getUTCMinutes() < 10;
    if (sweep) await sweepAi(env.DB).catch(() => undefined);
    const dbBudget = dbBudgetOf(env, sweep ? 2 : 1); // the query below
    const users = await env.DB.prepare(
      // Only users whose repo access was checked at a recent login (see ACCESS_DAYS).
      "SELECT u.id, u.login FROM users u LEFT JOIN repos r ON r.user_id = u.id " +
      `WHERE EXISTS (SELECT 1 FROM installations i WHERE i.user_id = u.id AND ${FRESH}) ` +
      "GROUP BY u.id ORDER BY MAX(r.scan_started_at IS NOT NULL) DESC, u.sync_tried_at IS NOT NULL, u.sync_tried_at, u.id",
    ).all<{ id: number; login: string }>();
    for (const u of users.results) {
      if (budget.left <= 0 || dbBudget.left <= 0) break;
      if (!isAllowed(env.ALLOWED_LOGINS, u.login)) continue; // removed from ALLOWED_LOGINS: stop copying their cards
      try { await syncUser(env, u.id, budget, dbBudget); } catch { /* one user's failure does not stop the others */ }
    }
  },
} satisfies ExportedHandler<Env>;
