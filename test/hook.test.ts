import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createHmac, generateKeyPairSync } from "node:crypto";
import worker, { applyChange } from "../src/index.ts";
import { signSession } from "../src/lib/crypto.ts";
import { readEvent } from "../src/lib/hook.ts";

const SHA = "a".repeat(40);
const pem = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();

function fakeD1() {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync("migrations").sort()) db.exec(readFileSync(`migrations/${f}`, "utf8"));
  const stmt = (sql: string, args: unknown[] = []) => {
    // D1 wants ?1 for all when numbered; node:sqlite takes them by position the same way.
    const exec = () => { const st = db.prepare(sql); return /^\s*SELECT/i.test(sql) ? { results: st.all(...(args as never[])), meta: { changes: 0 } } : { results: [], meta: { changes: Number(st.run(...(args as never[])).changes) } }; };
    return { bind: (...a: unknown[]) => stmt(sql, a), run: async () => exec(), all: async () => exec(), first: async () => exec().results[0] ?? null, exec };
  };
  const DB = { prepare: (sql: string) => stmt(sql), batch: async (l: { exec: () => unknown }[]) => l.map((s) => s.exec()) };
  return { db, DB };
}

/** Users 1 (me) and 2 (other) both have me/app through installation 9; user 3 has it through a check that is too old. */
function setup(vars: Record<string, string> = {}, pull: Record<string, unknown>[] = [{ mergeable_state: "clean" }]) {
  const { db, DB } = fakeD1();
  db.exec("INSERT INTO users (id, login) VALUES (1, 'me'), (2, 'other'), (3, 'old')");
  db.exec("INSERT INTO installations (user_id, installation_id, checked_at) VALUES (1, 9, datetime('now')), (2, 9, datetime('now')), (3, 9, datetime('now', '-8 days'))");
  db.exec("INSERT INTO repos (user_id, owner, name, installation_id, can_write, can_merge) VALUES (1, 'me', 'app', 9, 1, 1), (2, 'me', 'app', 9, 1, 1), (3, 'me', 'app', 9, 1, 1)");
  const calls: string[] = [];
  let reads = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input)); calls.push(`${init?.method ?? "GET"} ${u.pathname}`);
    if (u.pathname.endsWith("/access_tokens")) return Response.json({ token: "t" });
    if (/\/pulls\/\d+$/.test(u.pathname)) return Response.json({ state: "open", head: { sha: SHA }, additions: 5, ...pull[Math.min(reads++, pull.length - 1)] });
    if (u.pathname.endsWith("/check-runs")) return Response.json({ total_count: 1, check_runs: [{ status: "completed", conclusion: "success" }] });
    if (u.pathname.endsWith("/status")) return Response.json({ state: "pending", total_count: 0 });
    if (/\/(reviews|comments|labels)$/.test(u.pathname)) return Response.json([]);
    return new Response("no", { status: 404 });
  }) as typeof fetch;
  const env = { DB, GITHUB_APP_ID: "1", GITHUB_APP_PRIVATE_KEY: pem, GITHUB_WEBHOOK_SECRET: "hook", SESSION_SECRET: "s", ...vars } as never;
  const send = async (event: string, body: unknown, secret = "hook") => {
    const raw = JSON.stringify(body), work: Promise<unknown>[] = [];
    const r = await worker.fetch(new Request("https://s.example/webhook", { method: "POST", body: raw, headers: { "x-github-event": event, "x-hub-signature-256": "sha256=" + createHmac("sha256", secret).update(raw).digest("hex") } }) as never, env, { waitUntil: (p: Promise<unknown>) => work.push(p) } as never);
    await Promise.all(work);
    return r.status;
  };
  const cards = () => db.prepare("SELECT user_id AS u, number AS n, title, labels, kind FROM cards ORDER BY user_id, number").all().map((r) => ({ ...r })) as { u: number; n: number; title: string; labels: string; kind: string }[];
  const rev = (id = 1) => (db.prepare("SELECT rev FROM users WHERE id = ?").get(id) as { rev: number }).rev;
  return { db, env, send, cards, rev, calls };
}

const at = { installation: { id: 9 }, repository: { name: "app", owner: { login: "me" } } };
const issue = (number: number, o = {}) => ({ number, title: "T", state: "open", html_url: `https://github.com/me/app/issues/${number}`, created_at: "2026-01-01T00:00:00Z", labels: [], assignees: [], body: "secret body", ...o });

test("an issue event writes the card for everyone allowed who has the repo, without asking GitHub", async () => {
  const { send, cards, rev, calls } = setup();
  assert.equal(await send("issues", { ...at, action: "opened", issue: issue(5, { labels: [{ name: "z" }, { name: "decision-needed" }] }) }), 204);
  assert.deepEqual(cards().map((c) => [c.u, c.n, c.labels, c.kind]), [[1, 5, '["decision-needed","z"]', "decision"], [2, 5, '["decision-needed","z"]', "decision"]]);
  assert.deepEqual([rev(1), rev(2), rev(3)], [1, 1, 0]);
  // The same thing again, labels in another order: nothing changed.
  await send("issues", { ...at, action: "labeled", issue: issue(5, { labels: [{ name: "decision-needed" }, { name: "z" }] }) });
  assert.equal(rev(), 1);
  await send("issues", { ...at, action: "edited", issue: issue(5, { title: "New" }) });
  assert.equal(cards()[0].title, "New"); assert.equal(rev(), 2);
  await send("issues", { ...at, action: "closed", issue: issue(5, { state: "closed" }) });
  assert.deepEqual(cards(), []); assert.equal(rev(), 3);
  await send("issues", { ...at, action: "reopened", issue: issue(5) });
  await send("issues", { ...at, action: "deleted", issue: issue(5) });
  assert.deepEqual(cards(), []);
  assert.deepEqual(calls, []);
});

test("events that are unsigned, for another installation or for people not allowed save nothing", async () => {
  const { send, cards } = setup({ ALLOWED_LOGINS: "me" });
  assert.equal(await send("issues", { ...at, action: "opened", issue: issue(5) }, "wrong"), 401);
  assert.deepEqual(cards(), []);
  await send("issues", { ...at, installation: { id: 8 }, action: "opened", issue: issue(5) });
  await send("issues", { ...at, repository: { name: "else", owner: { login: "me" } }, action: "opened", issue: issue(5) });
  assert.deepEqual(cards(), []);
  assert.equal(await send("ping", { zen: "x" }), 204);
  await send("issues", { ...at, action: "opened", issue: issue(5) });
  assert.deepEqual(cards().map((c) => c.u), [1]);
});

test("a change also reaches the staged copy of a scan under way", async () => {
  const { db, send } = setup();
  db.exec("INSERT INTO cards_stage (user_id, owner, repo, number, title, url, created_at) VALUES (1, 'me', 'app', 5, 'Old', 'u', 'x')");
  await send("issues", { ...at, action: "labeled", issue: issue(5, { labels: [{ name: "cc-hold" }] }) });
  assert.deepEqual({ ...db.prepare("SELECT title, labels FROM cards_stage").get() }, { title: "T", labels: '["cc-hold"]' });
});

test("a new PR gets its state at once; finished checks read it again, once for all users", async () => {
  const { db, send, calls, rev } = setup();
  await send("pull_request", { ...at, action: "opened", pull_request: issue(7) });
  const st = () => db.prepare("SELECT user_id AS u, head_sha AS h, checks, merge_state AS m FROM pr_status ORDER BY user_id").all().map((r) => ({ ...r }));
  assert.deepEqual(st(), [1, 2].map((u) => ({ u, h: SHA, checks: "pass", m: "clean" })));
  assert.equal(calls.filter((c) => c === "GET /repos/me/app/pulls/7").length, 1);
  const r = rev(); calls.length = 0;
  await send("check_suite", { ...at, action: "completed", check_suite: { head_sha: SHA } });
  assert.equal(calls.length, 6);
  assert.equal(rev(), r, "read again and the same: no news");
  calls.length = 0;
  await send("check_suite", { ...at, action: "completed", check_suite: { head_sha: "b".repeat(40) } });
  await send("pull_request", { ...at, action: "labeled", pull_request: issue(7, { labels: [{ name: "x" }] }) });
  assert.deepEqual(calls, [], "another commit, or only a label: nothing to read");
  await send("pull_request", { ...at, action: "closed", pull_request: issue(7, { state: "closed" }) });
  assert.deepEqual(st(), []);
});

test("a merge state GitHub has not worked out yet is asked for once more", async () => {
  const { db, env } = setup({}, [{ mergeable_state: "unknown" }, { mergeable_state: "clean" }]);
  await applyChange(env, readEvent("pull_request", { ...at, action: "opened", pull_request: issue(7) })!, 0);
  assert.equal((db.prepare("SELECT merge_state AS m FROM pr_status").get() as { m: string }).m, "clean");
});

test("readEvent: only the review bot's comments on an open PR count, and nothing private is kept", () => {
  const c = (login: string, o = {}) => readEvent("issue_comment", { ...at, action: "edited", issue: issue(7, { pull_request: {}, ...o }), comment: { user: { login }, body: "b" } });
  assert.deepEqual(c("chatgpt-codex-connector[bot]")?.prs, [7]);
  assert.equal(c("someone"), null);
  assert.equal(c("chatgpt-codex-connector[bot]", { state: "closed" }), null);
  assert.equal(c("chatgpt-codex-connector[bot]", { pull_request: undefined }), null);
  assert.equal(readEvent("status", { ...at, sha: SHA, state: "pending" }), null);
  assert.equal(readEvent("status", { ...at, sha: SHA, state: "success" })?.sha, SHA);
  assert.deepEqual(readEvent("pull_request_review", { ...at, action: "submitted", pull_request: issue(7) })?.prs, [7]);
  assert.doesNotMatch(JSON.stringify(readEvent("issues", { ...at, action: "opened", issue: issue(5) })), /secret body/);
  for (const x of [null, "x", {}, { action: "opened" }]) assert.equal(readEvent("issues", x), null);
});

test("/api/rev gives the number to its owner only", async () => {
  const { send, env, rev } = setup();
  await send("issues", { ...at, action: "opened", issue: issue(5) });
  const cookie = "sente=" + await signSession("s", { uid: 1, login: "me", exp: Date.now() + 1e6 });
  const call = (h: Record<string, string>) => worker.fetch(new Request("https://s.example/api/rev", { headers: h }) as never, env, {} as never);
  assert.equal(rev(), 1);
  assert.deepEqual(await (await call({ cookie })).json(), { rev: 1 });
  assert.equal((await call({})).status, 401);
});

test("a card's version ignores sente's own labels and label order, and moves with anything else shown", async () => {
  const { send, env } = setup();
  const cookie = "sente=" + await signSession("s", { uid: 1, login: "me", exp: Date.now() + 1e6 });
  const v = async (o: object) => {
    await send("issues", { ...at, action: "edited", issue: issue(5, o) });
    const t = await (await worker.fetch(new Request("https://s.example/", { headers: { cookie } }) as never, env, {} as never)).text();
    return /data-v="([^"]+)"/.exec(t)?.[1];
  };
  const base = await v({ labels: [{ name: "a" }, { name: "b" }] });
  assert.ok(base);
  assert.equal(await v({ labels: [{ name: "b" }, { name: "cc-hold" }, { name: "cc-wait" }, { name: "a" }] }), base);
  assert.notEqual(await v({ labels: [{ name: "a" }] }), base);
  assert.notEqual(await v({ title: "New", labels: [{ name: "a" }, { name: "b" }] }), base);
});
