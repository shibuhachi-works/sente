import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { generateKeyPairSync } from "node:crypto";
import worker from "../src/index.ts";
import { signSession } from "../src/lib/crypto.ts";
import { estimate, modeOf } from "../src/lib/prlist.ts";

const pem = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();

/** Issue 5 and PR 7 (in the ready group) in me/app; GitHub keeps their labels. */
function setup(canWrite = 1) {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync("migrations").sort()) db.exec(readFileSync(`migrations/${f}`, "utf8"));
  const stmt = (sql: string, args: unknown[] = []) => {
    const exec = () => { const st = db.prepare(sql); return /^\s*SELECT/i.test(sql) ? { results: st.all(...(args as never[])), meta: { changes: 0 } } : { results: [], meta: { changes: Number(st.run(...(args as never[])).changes) } }; };
    return { bind: (...a: unknown[]) => stmt(sql, a), run: async () => exec(), all: async () => exec(), first: async () => exec().results[0] ?? null, exec };
  };
  const DB = { prepare: (sql: string) => stmt(sql), batch: async (l: { exec: () => unknown }[]) => l.map((s) => s.exec()) };
  db.exec("INSERT INTO users (id, login) VALUES (1, 'me')");
  db.exec("INSERT INTO installations (user_id, installation_id, checked_at) VALUES (1, 9, datetime('now'))");
  db.exec(`INSERT INTO repos (user_id, owner, name, installation_id, can_write, can_merge) VALUES (1, 'me', 'app', 9, ${canWrite}, ${canWrite})`);
  db.exec("INSERT INTO cards (user_id, owner, repo, number, is_pr, title, url, labels, kind, created_at) VALUES (1, 'me', 'app', 5, 0, 't', 'u', '[\"bug\"]', 'issue', '2026-01-01'), (1, 'me', 'app', 7, 1, 't', 'u', '[]', 'review', '2026-01-01')");
  db.exec("INSERT INTO pr_status (user_id, owner, repo, number, head_sha, merge_state, checks, review) VALUES (1, 'me', 'app', 7, 'a', 'clean', 'pass', 'ok')");
  const gh: Record<string, Set<string>> = { 5: new Set(["bug"]), 7: new Set() };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const p = decodeURIComponent(new URL(String(input)).pathname);
    if (p.endsWith("/access_tokens")) return Response.json({ token: "t" });
    if (p.endsWith("/permission")) return Response.json({ permission: "write", role_name: "write" });
    if (init?.method === "PATCH") return Response.json({ state: "closed" });
    const [, n, l] = /\/issues\/(\d+)\/labels(?:\/(.+))?$/.exec(p)!;
    if (init?.method === "POST") for (const x of JSON.parse(String(init.body)).labels) gh[n].add(x);
    if (init?.method === "DELETE" && !gh[n].delete(l)) return new Response("no", { status: 404 });
    return Response.json([...gh[n]].map((name) => ({ name })));
  }) as typeof fetch;
  const env = { DB, GITHUB_APP_ID: "1", GITHUB_APP_PRIVATE_KEY: pem, SESSION_SECRET: "s" } as never;
  const call = async (path: string, body?: unknown, h: Record<string, string> = { "x-sente": "1" }) => {
    const cookie = "sente=" + await signSession("s", { uid: 1, login: "me", exp: Date.now() + 1e6 });
    return worker.fetch(new Request("https://s.example" + path, { method: body ? "POST" : "GET", headers: { cookie, ...h }, body: body ? JSON.stringify(body) : undefined }) as never, env, {} as never);
  };
  const saved = (n: number) => JSON.parse((db.prepare("SELECT labels FROM cards WHERE number = ?").get(n) as { labels: string }).labels);
  return { db, call, gh, saved };
}

test("moving a card labels it on GitHub, and moving it back leaves no label", async () => {
  const { call, gh, saved } = setup();
  const issue = "github:me/app#5", pr = "github:me/app#7";
  assert.equal((await call("/api/mode", { key: issue, to: "judge" })).status, 200);
  assert.deepEqual([...gh[5]], ["bug", "cc-judge"]); assert.deepEqual(saved(5), ["bug", "cc-judge"]);
  assert.equal((await call("/api/mark", { key: issue, mark: "hold" })).status, 200);
  assert.deepEqual(saved(5), ["bug", "cc-hold", "cc-judge"], "sorting keeps the chosen tab");
  await call("/api/mode", { key: issue, to: "work" });
  assert.deepEqual([...gh[5]].sort(), ["bug", "cc-hold"]); assert.deepEqual(saved(5), ["bug", "cc-hold"]);
  // A PR that can be merged belongs to Decide by itself.
  await call("/api/mode", { key: pr, to: "work" });
  assert.deepEqual([...gh[7]], ["cc-work"]);
  await call("/api/mode", { key: pr, to: "judge" });
  assert.deepEqual([...gh[7]], []);
});

test("a move is refused without the page's header, a known tab, the person's own card and the right to label", async () => {
  const { call } = setup(), key = "github:me/app#5";
  assert.equal((await call("/api/mode", { key, to: "judge" }, {})).status, 403);
  assert.equal((await call("/api/mode", { key, to: "x" })).status, 400);
  assert.equal((await call("/api/mode", { key: "github:me/app#99", to: "judge" })).status, 410);
  const ro = setup(0);
  assert.equal((await ro.call("/api/mode", { key, to: "judge" })).status, 403);
  assert.deepEqual([...ro.gh[5]], ["bug"]);
});

test("a person's own choice of tab comes before the rules", () => {
  assert.equal(modeOf(true, ["cc-work"], "ready"), "work");
  assert.equal(modeOf(false, ["decision-needed", "cc-work"]), "work");
  assert.equal(modeOf(true, ["cc-judge"], "fix"), "judge");
});

test("the time for a change grows with its size, and is not guessed when the size is unknown", () => {
  const e = (additions: number, deletions = 0) => estimate({ head_sha: "a", additions, deletions });
  assert.deepEqual([e(4), e(80), e(200, 50), e(420, 377), e(2000)], [10, 20, 45, 90, 180]);
  assert.equal(estimate({ head_sha: null, additions: null, deletions: null }), null);
  assert.equal(estimate({ head_sha: "", additions: 0, deletions: 0 }), null);
});

test("the overview counts what was cleared in the last 7 days, each card once", async () => {
  const { db, call } = setup();
  db.exec("INSERT INTO history (user_id, owner, repo, number, action, at) VALUES (1, 'me', 'app', 1, 'merge', datetime('now')), (1, 'me', 'app', 2, 'done', datetime('now', '-6 days')), (1, 'me', 'app', 2, 'done', datetime('now')), (1, 'me', 'app', 3, 'skip', datetime('now', '-8 days')), (1, 'me', 'app', 4, 'hold', datetime('now'))");
  assert.ok((await (await call("/")).text()).includes('<dd id="n-week">2</dd>'));
});

test("closing a card says how many were cleared this week, without counting one closed again twice", async () => {
  const { db, call } = setup();
  db.exec("INSERT INTO history (user_id, owner, repo, number, action, at) VALUES (1, 'me', 'app', 5, 'done', datetime('now', '-1 day')), (1, 'me', 'app', 2, 'done', datetime('now'))");
  const r = await call("/api/close", { key: "github:me/app#5", reason: "completed" });
  assert.deepEqual([r.status, await r.json()], [200, { ok: true, week: 2 }]);
});
