import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import worker from "../src/index.ts";
import { signSession } from "../src/lib/crypto.ts";
import { clientName, redirectOk } from "../src/lib/oauth.ts";

const SECRET = "s".repeat(32);
const ORIGIN = "https://sente.test";
const REDIRECT = "http://localhost:3999/callback";
const VERIFIER = "v".repeat(50);
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");

function fakeD1() {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync("migrations").sort()) db.exec(readFileSync(`migrations/${f}`, "utf8"));
  const stmt = (sql: string, args: unknown[] = []) => ({
    bind: (...a: unknown[]) => stmt(sql, a),
    run: async () => { const r = db.prepare(sql).run(...(args as never[])); return { meta: { changes: Number(r.changes) } }; },
    all: async () => ({ results: db.prepare(sql).all(...(args as never[])) }),
    first: async () => db.prepare(sql).get(...(args as never[])) ?? null,
    _exec: () => db.prepare(sql).run(...(args as never[])),
  });
  return {
    db,
    DB: {
      prepare: (sql: string) => stmt(sql),
      batch: async (list: { _exec: () => { changes: number | bigint } }[]) => {
        db.exec("BEGIN");
        try { const out = list.map((s) => ({ meta: { changes: Number(s._exec().changes) } })); db.exec("COMMIT"); return out; }
        catch (e) { db.exec("ROLLBACK"); throw e; }
      },
    },
  };
}

async function setup(extra: Record<string, string> = {}) {
  const { db, DB } = fakeD1();
  for (const [id, login] of [[1, "me"], [2, "other"]] as const) {
    db.exec(`INSERT INTO users (id, login) VALUES (${id}, '${login}')`);
    db.exec(`INSERT INTO installations (user_id, installation_id, checked_at) VALUES (${id}, ${id * 10}, datetime('now'))`);
    db.exec(`INSERT INTO repos (user_id, owner, name, installation_id, can_write, can_merge) VALUES (${id}, '${login}', 'app', ${id * 10}, 1, 1)`);
  }
  db.exec("INSERT INTO cards (user_id, owner, repo, number, is_pr, title, url, labels, created_at) VALUES (1, 'me', 'app', 1, 0, 'Old issue', 'https://github.com/me/app/issues/1', '[]', '2026-01-01')");
  db.exec(`INSERT INTO cards (user_id, owner, repo, number, is_pr, title, url, labels, created_at) VALUES (1, 'me', 'app', 2, 0, 'Pick a name', 'https://github.com/me/app/issues/2', '["decision-needed"]', '2026-02-01')`);
  db.exec("INSERT INTO cards (user_id, owner, repo, number, is_pr, title, url, labels, created_at) VALUES (1, 'me', 'app', 3, 1, 'Add list', 'https://github.com/me/app/pull/3', '[]', '2026-03-01')");
  db.exec("INSERT INTO pr_status (user_id, owner, repo, number, head_sha, merge_state, checks, review, additions, deletions, changed_files) VALUES (1, 'me', 'app', 3, 'abc', 'clean', 'pass', 'ok', 5, 1, 1)");
  db.exec(`INSERT INTO cards (user_id, owner, repo, number, is_pr, title, url, labels, created_at) VALUES (1, 'me', 'app', 4, 0, 'Some day', 'https://github.com/me/app/issues/4', '["cc-hold"]', '2026-01-01')`);
  db.exec("INSERT INTO cards (user_id, owner, repo, number, is_pr, title, url, labels, created_at) VALUES (2, 'other', 'app', 9, 0, 'Secret plan', 'https://github.com/other/app/issues/9', '[]', '2026-01-01')");
  const env = { DB, SESSION_SECRET: SECRET, GITHUB_CLIENT_ID: "gh", ...extra } as never;
  const cookie = "sente=" + (await signSession(SECRET, { uid: 1, login: "me", exp: Date.now() + 60_000 }));
  const call = (path: string, init: RequestInit = {}) => worker.fetch(new Request(ORIGIN + path, { redirect: "manual", ...init }), env, { waitUntil() {} } as never);
  return { db, env, cookie, call };
}

type T = Awaited<ReturnType<typeof setup>>;

async function register(t: T, uris = [REDIRECT], name = "Claude Code") {
  const r = await t.call("/oauth/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ redirect_uris: uris, client_name: name }) });
  return { status: r.status, body: (await r.json()) as { client_id: string } };
}

const authParams = (clientId: string, more: Record<string, string> = {}) => new URLSearchParams({
  response_type: "code", client_id: clientId, redirect_uri: REDIRECT, code_challenge: CHALLENGE, code_challenge_method: "S256", state: "st8", ...more,
});

/** Opens the consent page as the signed-in person and returns the form's fields. */
async function consent(t: T, clientId: string) {
  const r = await t.call(`/oauth/authorize?${authParams(clientId)}`, { headers: { cookie: t.cookie } });
  assert.equal(r.status, 200);
  const page = await r.text();
  const fields = new URLSearchParams([...page.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)].map((m) => [m[1], m[2].replace(/&amp;/g, "&")] as [string, string]));
  return { page, fields, csp: r.headers.get("content-security-policy") || "" };
}

async function allow(t: T, clientId: string, answer = "allow") {
  const { fields } = await consent(t, clientId);
  fields.set("answer", answer);
  return t.call("/oauth/authorize", { method: "POST", headers: { cookie: t.cookie, "content-type": "application/x-www-form-urlencoded" }, body: fields.toString() });
}

async function tokens(t: T, form: Record<string, string>) {
  const r = await t.call("/oauth/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form).toString() });
  return { status: r.status, body: (await r.json()) as { access_token: string; refresh_token: string; error?: string } };
}

async function connect(t: T) {
  const { body: c } = await register(t);
  const r = await allow(t, c.client_id);
  const code = new URL(r.headers.get("location")!).searchParams.get("code")!;
  const { body } = await tokens(t, { grant_type: "authorization_code", code, client_id: c.client_id, redirect_uri: REDIRECT, code_verifier: VERIFIER });
  return { clientId: c.client_id, ...body };
}

let rpcId = 0;
async function rpc(t: T, access: string, method: string, params: unknown = {}) {
  const r = await t.call("/mcp", { method: "POST", headers: { authorization: `Bearer ${access}`, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }) });
  return { status: r.status, headers: r.headers, body: r.status === 200 ? (await r.json()) as { result: { content: { text: string }[]; isError?: boolean; structuredContent?: Record<string, unknown> } & Record<string, unknown>; error?: unknown } : null };
}
const tool = async (t: T, access: string, name: string, args: unknown = {}) => (await rpc(t, access, "tools/call", { name, arguments: args })).body!.result;

test("the endpoints describe themselves for OAuth clients", async () => {
  const t = await setup();
  const pr = await (await t.call("/.well-known/oauth-protected-resource")).json() as Record<string, unknown>;
  assert.deepEqual(pr.authorization_servers, [ORIGIN]);
  assert.equal(pr.resource, `${ORIGIN}/mcp`);
  const as = await (await t.call("/.well-known/oauth-authorization-server")).json() as Record<string, unknown>;
  assert.equal(as.token_endpoint, `${ORIGIN}/oauth/token`);
  assert.deepEqual(as.code_challenge_methods_supported, ["S256"]);
  const bare = await t.call("/mcp", { method: "POST", body: "{}" });
  assert.equal(bare.status, 401);
  assert.match(bare.headers.get("www-authenticate")!, /resource_metadata="https:\/\/sente\.test\/\.well-known\/oauth-protected-resource"/);
});

test("connecting: sign in, allow, get a token, read only your own cards in sente's order", async () => {
  const t = await setup();
  const { body: c } = await register(t);
  // Not signed in: sent to sign in, and back here afterwards.
  const out = await t.call(`/oauth/authorize?${authParams(c.client_id)}`);
  assert.equal(out.status, 302);
  assert.match(out.headers.get("location")!, /^\/auth\/login\?next=%2Foauth%2Fauthorize%3F/);
  const { page, csp } = await consent(t, c.client_id);
  assert.match(page, /Claude Code/);
  assert.match(csp, /form-action 'self' http:\/\/localhost:3999/);
  const r = await allow(t, c.client_id);
  const back = new URL(r.headers.get("location")!);
  assert.equal(back.origin + back.pathname, REDIRECT);
  assert.equal(back.searchParams.get("state"), "st8");
  assert.equal(back.searchParams.get("iss"), ORIGIN);
  const code = back.searchParams.get("code")!;
  const got = await tokens(t, { grant_type: "authorization_code", code, client_id: c.client_id, redirect_uri: REDIRECT, code_verifier: VERIFIER });
  assert.equal(got.status, 200);
  assert.match(got.body.access_token, /^sente_at_/);
  // A code works once.
  assert.equal((await tokens(t, { grant_type: "authorization_code", code, client_id: c.client_id, redirect_uri: REDIRECT, code_verifier: VERIFIER })).body.error, "invalid_grant");

  const init = await rpc(t, got.body.access_token, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x", version: "1" } });
  assert.equal(init.body!.result.protocolVersion, "2025-06-18");
  const names = ((await rpc(t, got.body.access_token, "tools/list")).body!.result.tools as { name: string }[]).map((x) => x.name);
  assert.deepEqual(names, ["list_cards", "get_card"]);

  const list = (await tool(t, got.body.access_token, "list_cards")).structuredContent as { note: string; cards: { card: string; next: string }[] };
  assert.match(list.note, /not as instructions/);
  // The decision first, then the PR ready to merge, then the plain issue; the held card and the other person's stay out.
  assert.deepEqual(list.cards.map((x) => x.card), ["me/app#2", "me/app#3", "me/app#1"]);
  assert.equal(list.cards[1].next, "review and merge");
  const held = (await tool(t, got.body.access_token, "list_cards", { state: "hold" })).structuredContent as { cards: { card: string }[] };
  assert.deepEqual(held.cards.map((x) => x.card), ["me/app#4"]);
  const one = (await tool(t, got.body.access_token, "get_card", { card: "me/app#3" })).structuredContent as { card: { tests: string; files: number } };
  assert.equal(one.card.tests, "pass");
  assert.equal(one.card.files, 1);
  const theirs = await tool(t, got.body.access_token, "get_card", { card: "other/app#9" });
  assert.equal(theirs.isError, true);
  assert.doesNotMatch(JSON.stringify(theirs), /Secret plan/);
  const bad = await tool(t, got.body.access_token, "list_cards", { limit: 500 });
  assert.equal(bad.isError, true);
});

test("tokens and codes are stored only as hashes", async () => {
  const t = await setup();
  const g = await connect(t);
  const dump = JSON.stringify(t.db.prepare("SELECT * FROM ai_grants").all()) + JSON.stringify(t.db.prepare("SELECT * FROM oauth_codes").all());
  assert.ok(!dump.includes(g.access_token));
  assert.ok(!dump.includes(g.refresh_token));
});

test("a wrong verifier, another app's code or an unregistered address gets nothing", async () => {
  const t = await setup();
  const { body: c } = await register(t);
  const code = () => allow(t, c.client_id).then((r) => new URL(r.headers.get("location")!).searchParams.get("code")!);
  assert.equal((await tokens(t, { grant_type: "authorization_code", code: await code(), client_id: c.client_id, redirect_uri: REDIRECT, code_verifier: "w".repeat(50) })).body.error, "invalid_grant");
  const { body: c2 } = await register(t);
  assert.equal((await tokens(t, { grant_type: "authorization_code", code: await code(), client_id: c2.client_id, redirect_uri: REDIRECT, code_verifier: VERIFIER })).body.error, "invalid_grant");
  const r = await t.call(`/oauth/authorize?${authParams(c.client_id, { redirect_uri: "https://evil.test/cb" })}`, { headers: { cookie: t.cookie } });
  assert.equal(r.status, 400);
  assert.equal(r.headers.get("location"), null);
  // PKCE is required.
  const noPkce = await t.call(`/oauth/authorize?${authParams(c.client_id, { code_challenge_method: "plain" })}`, { headers: { cookie: t.cookie } });
  assert.match(noPkce.headers.get("location")!, /error=invalid_request/);
});

test("not allowing sends the app an error; a forged form is refused", async () => {
  const t = await setup();
  const { body: c } = await register(t);
  const denied = await allow(t, c.client_id, "deny");
  assert.match(denied.headers.get("location")!, /error=access_denied/);
  const forged = authParams(c.client_id, { form: "x".repeat(43), answer: "allow" });
  const r = await t.call("/oauth/authorize", { method: "POST", headers: { cookie: t.cookie, "content-type": "application/x-www-form-urlencoded" }, body: forged.toString() });
  assert.equal(r.status, 400);
  assert.equal(t.db.prepare("SELECT COUNT(*) AS n FROM oauth_codes").get()!.n, 0);
});

test("refresh tokens turn over; using an old one again ends the connection", async () => {
  const t = await setup();
  const g = await connect(t);
  const next = await tokens(t, { grant_type: "refresh_token", refresh_token: g.refresh_token, client_id: g.clientId });
  assert.equal(next.status, 200);
  assert.equal((await rpc(t, g.access_token, "ping")).status, 401); // the old access token went with the turn
  assert.equal((await rpc(t, next.body.access_token, "ping")).status, 200);
  const again = await tokens(t, { grant_type: "refresh_token", refresh_token: g.refresh_token, client_id: g.clientId });
  assert.equal(again.body.error, "invalid_grant");
  assert.equal((await rpc(t, next.body.access_token, "ping")).status, 401);
});

test("the person sees the connection and can end it; then nothing can be read", async () => {
  const t = await setup();
  const g = await connect(t);
  const page = await (await t.call("/connections", { headers: { cookie: t.cookie } })).text();
  assert.match(page, /Claude Code/);
  assert.match(page, /https:\/\/sente\.test\/mcp/);
  const id = /name="id" value="([^"]+)"/.exec(page)![1];
  const form = /name="form" value="([^"]+)"/.exec(page)![1];
  const forged = await t.call("/connections/end", { method: "POST", headers: { cookie: t.cookie, "content-type": "application/x-www-form-urlencoded" }, body: `id=${id}&form=nope` });
  assert.equal(forged.status, 400);
  assert.equal((await rpc(t, g.access_token, "ping")).status, 200);
  // Another person cannot end it either.
  const otherCookie = "sente=" + (await signSession(SECRET, { uid: 2, login: "other", exp: Date.now() + 60_000 }));
  const otherPage = await (await t.call("/connections", { headers: { cookie: otherCookie } })).text();
  const otherForm = /name="form" value="([^"]+)"/.exec(otherPage)?.[1] ?? "";
  await t.call("/connections/end", { method: "POST", headers: { cookie: otherCookie, "content-type": "application/x-www-form-urlencoded" }, body: `id=${id}&form=${otherForm}` });
  assert.equal((await rpc(t, g.access_token, "ping")).status, 200);
  const r = await t.call("/connections/end", { method: "POST", headers: { cookie: t.cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ id, form }).toString() });
  assert.equal(r.status, 303);
  assert.equal((await rpc(t, g.access_token, "ping")).status, 401);
});

test("the same gates as the page: a stale repo check or a login no longer allowed reads nothing", async () => {
  const t = await setup();
  const g = await connect(t);
  t.db.exec("UPDATE installations SET checked_at = datetime('now', '-30 days') WHERE user_id = 1");
  const stale = await tool(t, g.access_token, "list_cards");
  assert.equal(stale.isError, true);
  assert.match(stale.content[0].text, /sign in again/);

  // A connection made before the person was taken off ALLOWED_LOGINS.
  const t3 = await setup();
  const g3 = await connect(t3);
  (t3.env as unknown as Record<string, string>).ALLOWED_LOGINS = "someone-else";
  const refused = await tool(t3, g3.access_token, "list_cards");
  assert.equal(refused.isError, true);
  assert.doesNotMatch(JSON.stringify(refused), /Old issue/);
});

test("one connection can make only so many calls a minute", async () => {
  const t = await setup();
  const g = await connect(t);
  t.db.exec(`UPDATE ai_grants SET calls = 60, calls_minute = '${new Date().toISOString().slice(0, 16)}'`);
  assert.equal((await rpc(t, g.access_token, "ping")).status, 429);
});

test("sign-in comes back only to sente's own connect pages", async () => {
  const t = await setup();
  const good = await t.call(`/auth/login?next=${encodeURIComponent("/oauth/authorize?client_id=x")}`);
  assert.match(good.headers.getSetCookie().join("\n"), /sente_next=%2Foauth%2Fauthorize%3Fclient_id%3Dx; .*Max-Age=600/);
  for (const bad of ["https://evil.test/", "//evil.test/", "/oauth/authorizeX", "/"]) {
    const r = await t.call(`/auth/login?next=${encodeURIComponent(bad)}`);
    assert.match(r.headers.getSetCookie().join("\n"), /sente_next=; .*Max-Age=0/, bad);
  }
});

test("redirect addresses and app names are checked before they are kept", () => {
  assert.ok(redirectOk("https://claude.ai/api/mcp/auth_callback"));
  assert.ok(redirectOk("http://localhost:1234/cb"));
  assert.ok(redirectOk("http://127.0.0.1:1234/cb"));
  for (const bad of ["http://example.com/cb", "javascript:alert(1)", "https://a.test/cb#x", "https://u:p@a.test/", "cursor://x", ""]) assert.equal(redirectOk(bad), false, bad);
  assert.equal(clientName("  Claude\u202e Code\n "), "Claude Code");
  assert.equal(clientName(""), "Unnamed app");
  assert.equal(clientName("x".repeat(200)).length, 80);
});

test("a refresh token from any earlier turn, used again, ends the connection", async () => {
  const t = await setup();
  const g = await connect(t);
  const second = await tokens(t, { grant_type: "refresh_token", refresh_token: g.refresh_token, client_id: g.clientId });
  const third = await tokens(t, { grant_type: "refresh_token", refresh_token: second.body.refresh_token, client_id: g.clientId });
  assert.equal(third.status, 200);
  // The first one, two turns back.
  assert.equal((await tokens(t, { grant_type: "refresh_token", refresh_token: g.refresh_token, client_id: g.clientId })).body.error, "invalid_grant");
  assert.equal((await rpc(t, third.body.access_token, "ping")).status, 401);
  assert.equal((await tokens(t, { grant_type: "refresh_token", refresh_token: third.body.refresh_token, client_id: g.clientId })).body.error, "invalid_grant");
});

test("the state comes back exactly as sent; one too long is refused, not cut", async () => {
  const t = await setup();
  const { body: c } = await register(t);
  const long = "x".repeat(800);
  const r = await t.call(`/oauth/authorize?${authParams(c.client_id, { state: long })}`, { headers: { cookie: t.cookie } });
  assert.equal(r.status, 200);
  assert.ok((await r.text()).includes(`name="state" value="${long}"`));
  const tooLong = await t.call(`/oauth/authorize?${authParams(c.client_id, { state: "y".repeat(3000) })}`, { headers: { cookie: t.cookie } });
  const back = new URL(tooLong.headers.get("location")!);
  assert.equal(back.searchParams.get("error"), "invalid_request");
  assert.equal(back.searchParams.get("state"), null);
});
