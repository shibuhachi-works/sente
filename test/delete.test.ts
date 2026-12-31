import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { generateKeyPairSync } from "node:crypto";
import worker, { applyChange, syncUser } from "../src/index.ts";
import { signSession } from "../src/lib/crypto.ts";
import { Budget } from "../src/lib/github.ts";
import { DICT } from "../src/lib/i18n.ts";
import { hashToken } from "../src/lib/oauth.ts";

const pem = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const NOW = "datetime('now')", LATER = "datetime('now', '+1 hours')";

/** Users 1 (me) and 2 (other), both with a row in every table that is about a person. */
async function setup() {
  const db = new DatabaseSync(":memory:"); // foreign keys are on, as in D1
  for (const f of readdirSync("migrations").sort()) db.exec(readFileSync(`migrations/${f}`, "utf8"));
  const stmt = (sql: string, args: unknown[] = []) => ({
    bind: (...a: unknown[]) => stmt(sql, a),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...(args as never[])).changes) } }),
    all: async () => ({ results: db.prepare(sql).all(...(args as never[])) }),
    first: async () => db.prepare(sql).get(...(args as never[])) ?? null,
    _exec: () => db.prepare(sql).run(...(args as never[])),
  });
  const DB = {
    prepare: (sql: string) => stmt(sql),
    batch: async (list: { _exec: () => { changes: number | bigint } }[]) => {
      db.exec("BEGIN");
      try { const out = list.map((s) => ({ meta: { changes: Number(s._exec().changes) } })); db.exec("COMMIT"); return out; }
      catch (e) { db.exec("ROLLBACK"); throw e; }
    },
  };
  db.exec("INSERT INTO oauth_clients (id, name, redirect_uris) VALUES ('app', 'AI', '[]')");
  for (const [id, login] of [[1, "me"], [2, "other"]] as const) {
    db.exec(`INSERT INTO users (id, login, created_at) VALUES (${id}, '${login}', datetime('now', '-1 days'))`);
    db.exec(`INSERT INTO installations (user_id, installation_id, checked_at) VALUES (${id}, 9, ${NOW})`);
    db.exec(`INSERT INTO repos (user_id, owner, name, installation_id, can_write, can_merge) VALUES (${id}, 'example', 'app', 9, 1, 1)`);
    for (const t of ["cards", "cards_stage"]) db.exec(`INSERT INTO ${t} (user_id, owner, repo, number, is_pr, title, url, created_at) VALUES (${id}, 'example', 'app', 1, 1, 'T', 'https://github.com/example/app/pull/1', '2026-01-01')`);
    db.exec(`INSERT INTO pr_status (user_id, owner, repo, number, head_sha, merge_state, checks, review) VALUES (${id}, 'example', 'app', 1, 'old', 'clean', 'pass', 'ok')`);
    db.exec(`INSERT INTO scores (user_id, owner, repo, number, points) VALUES (${id}, 'example', 'app', 1, 5)`);
    db.exec(`INSERT INTO history (user_id, owner, repo, number, action) VALUES (${id}, 'example', 'app', 1, 'hold')`);
    db.exec(`INSERT INTO extra_cards (user_id, id, title) VALUES (${id}, 'x', 'T')`);
    db.exec(`INSERT INTO oauth_codes (hash, client_id, user_id, redirect_uri, challenge, expires_at) VALUES ('c${id}', 'app', ${id}, 'r', 'c', ${LATER})`);
    db.exec(`INSERT INTO ai_grants (id, user_id, client_id, client_name, access_hash, access_expires_at, refresh_hash, refresh_expires_at) VALUES ('g${id}', ${id}, 'app', 'AI', '${await hashToken(`at${id}`)}', ${LATER}, 'r${id}', ${LATER})`);
    db.exec(`INSERT INTO ai_spent_refresh (hash, grant_id) VALUES ('s${id}', 'g${id}')`);
  }
  const env = { DB, SESSION_SECRET: "s", GITHUB_APP_ID: "1", GITHUB_APP_PRIVATE_KEY: pem, GITHUB_CLIENT_ID: "i", GITHUB_CLIENT_SECRET: "c" } as never;
  const cookieAt = async (iat?: number, uid = 1) => "sente=" + (await signSession("s", { uid, login: uid === 1 ? "me" : "other", exp: Date.now() + 3e6, ...(iat ? { iat } : {}) }));
  const cookie = await cookieAt(Date.now() - 3_600_000);
  const call = (path: string, init: RequestInit = {}, as = cookie) => worker.fetch(new Request(`https://s.example${path}`, { redirect: "manual", ...init, headers: { cookie: as, ...(init.headers ?? {}) } }) as never, env, { waitUntil() {} } as never);
  const post = (form: string, as = cookie) => call("/account/delete", { method: "POST", body: new URLSearchParams({ form }) }, as);
  const formKey = async (as = cookie) => /name="form" value="([^"]+)"/.exec(await (await call("/account/delete", {}, as)).text())![1];
  const mcp = (token: string) => call("/mcp", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_cards" } }) }, "");
  return { db, env, call, post, formKey, mcp, cookieAt };
}
type T = Awaited<ReturnType<typeof setup>>;

/** Every table that is about a person, read from the database itself, so a table added later cannot be forgotten. */
const personal = (db: DatabaseSync) => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name)
  .flatMap((t) => { const c = (db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((x) => x.name); return t === "users" ? [[t, "id"]] : c.includes("user_id") ? [[t, "user_id"]] : []; });
const rowsOf = ({ db }: T, uid: number) => Object.fromEntries([
  ...personal(db).map(([t, c]) => [t, db.prepare(`SELECT * FROM ${t} WHERE ${c} = ?`).all(uid)]),
  ["ai_spent_refresh", db.prepare("SELECT * FROM ai_spent_refresh WHERE hash = ?").all(`s${uid}`)],
].map(([t, r]) => [t, JSON.parse(JSON.stringify(r))])) as Record<string, unknown[]>;
const nothing = (t: T) => assert.deepEqual(Object.entries(rowsOf(t, 1)).filter(([, r]) => r.length), []);

test("deleting takes out every row of that person and leaves everyone else's as they were", async () => {
  const t = await setup();
  globalThis.fetch = (async () => { throw new Error("GitHub was asked"); }) as typeof fetch;
  const before = rowsOf(t, 2);
  for (const [name, rows] of Object.entries(rowsOf(t, 1))) assert.equal(rows.length, 1, `the test has no row in ${name}`);
  const r = await t.post(await t.formKey());
  assert.equal(r.status, 303);
  assert.equal(r.headers.get("location"), "/account/deleted");
  assert.match(r.headers.get("set-cookie")!, /^sente=;.*Max-Age=0/);
  nothing(t);
  assert.deepEqual(rowsOf(t, 2), before);
  assert.equal(t.db.prepare("SELECT COUNT(*) AS n FROM oauth_clients").get()!.n, 1);
  const done = await (await t.call("/account/deleted", {}, "")).text();
  assert.ok(done.includes(DICT.en.del.again));
  assert.match(done, /href="https:\/\/github\.com\/settings\/installations"/);
});

test("the menu leads to a page that says what goes and what stays, and opening it deletes nothing", async () => {
  const t = await setup();
  assert.match(await (await t.call("/")).text(), /href="\/account\/delete"/);
  const page = await (await t.call("/account/delete")).text();
  for (const k of ["goes", "cards", "history", "ais", "github"] as const) assert.ok(page.includes(DICT.en.del[k]), k);
  assert.equal(rowsOf(t, 1).users.length, 1);
});

test("a request that did not come from that page is refused", async () => {
  const t = await setup();
  const others = await t.formKey(await t.cookieAt(Date.now(), 2));
  for (const form of ["", "x", others]) assert.equal((await t.post(form)).status, 400);
  assert.equal((await t.post(await t.formKey(), "")).status, 401);
  for (const [name, rows] of Object.entries(rowsOf(t, 1))) assert.equal(rows.length, 1, name);
});

test("a connected AI can no longer read, and another person's still can", async () => {
  const t = await setup();
  assert.equal((await t.mcp("at1")).status, 200);
  await t.post(await t.formKey());
  assert.equal((await t.mcp("at1")).status, 401);
  assert.equal((await t.mcp("at2")).status, 200);
});

test("other devices are signed out, and stay so after the person signs in again", async () => {
  const t = await setup();
  const old = await t.cookieAt(Date.now() - 3_600_000), plain = await t.cookieAt();
  await t.post(await t.formKey());
  for (const c of [old, plain]) {
    const page = await (await t.call("/", {}, c)).text();
    assert.ok(page.includes(DICT.en.tagline) && page.includes('href="/auth/login"'));
    assert.ok(!page.includes(DICT.en.start.installTitle));
    assert.equal((await t.call("/api/rev", {}, c)).status, 401);
  }
  t.db.exec("INSERT INTO users (id, login) VALUES (1, 'me')");
  assert.equal((await t.call("/api/rev", {}, old)).status, 401);
  assert.equal((await t.call("/api/rev", {}, await t.cookieAt(Date.now()))).status, 200);
});

/** GitHub with one open PR and `issues` more; `during` runs once, when a request to an address that matches comes in. */
function github(at: RegExp, during: () => Promise<unknown>, issues = 1) {
  let ran = false;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const u = new URL(String(input)), p = u.pathname;
    if (!ran && at.test(p)) { ran = true; await during(); }
    if (p.endsWith("/access_tokens")) return Response.json({ token: "t" });
    if (p === "/installation/repositories") return Response.json({ repositories: [{ name: "app", owner: { login: "example" } }] });
    if (/\/pulls\/\d+$/.test(p)) return Response.json({ state: "open", head: { sha: "new" }, base: { ref: "main" }, mergeable_state: "clean", additions: 1, deletions: 0, changed_files: 1 });
    if (p.endsWith("/check-runs")) return Response.json({ total_count: 0, check_runs: [] });
    if (p.endsWith("/status")) return Response.json({ state: "success", total_count: 0, statuses: [] });
    if (/\/(reviews|comments)$/.test(p) || u.searchParams.get("state") === "closed") return Response.json([]);
    const page = Number(u.searchParams.get("page") ?? 1);
    return Response.json(Array.from({ length: issues }, (_, i) => i + 1).slice((page - 1) * 100, page * 100)
      .map((number) => ({ number, title: "T", html_url: `https://github.com/example/app/issues/${number}`, created_at: "2026-01-01", labels: [] })));
  }) as typeof fetch;
  return () => ran;
}

test("a sync under way when the person deletes their data brings no row back", async () => {
  for (const [at, issues] of [[/access_tokens$/, 1], [/\/installation\/repositories$/, 1], [/\/pulls\/1$/, 1], [/\/issues$/, 1], [/\/issues$/, 150]] as const) {
    const t = await setup();
    const key = await t.formKey(), before = rowsOf(t, 2);
    t.db.exec("UPDATE pr_status SET checked_at = datetime('now', '-1 hours') WHERE user_id = 1");
    const ran = github(at, () => t.post(key), issues);
    await syncUser(t.env, 1, new Budget(45), undefined, undefined, 0).catch(() => undefined);
    assert.ok(ran(), String(at));
    nothing(t);
    assert.deepEqual(rowsOf(t, 2), before);
  }
});

test("a webhook under way brings no row back either, and still updates everyone else", async () => {
  const t = await setup();
  const key = await t.formKey();
  const ran = github(/\/pulls\/1$/, () => t.post(key));
  await applyChange(t.env, { repo: { owner: "example", name: "app" }, inst: 9, prs: [1] } as never, 0);
  assert.ok(ran());
  nothing(t);
  assert.equal((rowsOf(t, 2).pr_status[0] as { head_sha: string }).head_sha, "new");
});
