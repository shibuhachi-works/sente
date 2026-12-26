import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker, { saveAccess } from "../src/index.ts";
import { signSession } from "../src/lib/crypto.ts";
import { allCards, listArgs, listCards } from "../src/lib/mcp.ts";

/** Two people who both see me/app (issue 1, and issue 2 which is urgent); person 1 also sees me/lib (issue 3). */
function setup(migrations = readdirSync("migrations").sort()) {
  const db = new DatabaseSync(":memory:");
  for (const f of migrations) db.exec(readFileSync(`migrations/${f}`, "utf8"));
  const stmt = (sql: string, args: unknown[] = []) => {
    const exec = () => { const st = db.prepare(sql); return /^\s*SELECT/i.test(sql) ? { results: st.all(...(args as never[])), meta: { changes: 0 } } : { results: [], meta: { changes: Number(st.run(...(args as never[])).changes) } }; };
    return { bind: (...a: unknown[]) => stmt(sql, a), run: async () => exec(), all: async () => exec(), first: async () => exec().results[0] ?? null, exec };
  };
  const DB = { prepare: (sql: string) => stmt(sql), batch: async (l: { exec: () => unknown }[]) => l.map((s) => s.exec()) };
  db.exec("INSERT INTO users (id, login) VALUES (1, 'me'), (2, 'you')");
  db.exec("INSERT INTO installations (user_id, installation_id, checked_at) VALUES (1, 9, datetime('now')), (2, 9, datetime('now'))");
  db.exec("INSERT INTO repos (user_id, owner, name, installation_id) VALUES (1, 'me', 'app', 9), (1, 'me', 'lib', 9), (2, 'me', 'app', 9)");
  const card = (uid: number, repo: string, n: number, labels = "[]") => `(${uid}, 'me', '${repo}', ${n}, 0, 't', 'u', '${labels}', 'issue', '2026-01-01')`;
  db.exec("INSERT INTO cards (user_id, owner, repo, number, is_pr, title, url, labels, kind, created_at) VALUES " +
    [card(1, "app", 1), card(1, "app", 2, '["urgent"]'), card(1, "lib", 3), card(2, "app", 1), card(2, "app", 2, '["urgent"]')].join());
  globalThis.fetch = (async (u: unknown) => { throw new Error(`called ${String(u)}`); }) as typeof fetch; // GitHub is never touched
  const env = { DB, SESSION_SECRET: "s", URGENT_LABELS: "urgent" } as never;
  const call = async (path: string, body?: unknown, uid = 1, h: Record<string, string> = { "x-sente": "1" }) =>
    worker.fetch(new Request("https://s.example" + path, { method: body ? "POST" : "GET", headers: { cookie: uid ? "sente=" + await signSession("s", { uid, login: uid === 1 ? "me" : "you", exp: Date.now() + 1e6 }) : "", ...h }, body: body ? JSON.stringify(body) : undefined }) as never, env, {} as never);
  const shown = async (uid = 1) => [...(await (await call("/", undefined, uid)).text()).matchAll(/data-k="github:me\/(\w+#\d+)"/g)].map((m) => m[1]).sort();
  const rev = () => (db.prepare("SELECT rev FROM users WHERE id = 1").get() as { rev: number }).rev;
  return { db, env, call, shown, rev };
}

test("a hidden repo leaves the person's own page except for urgent cards, and comes back", async () => {
  const { call, shown, rev } = setup();
  assert.deepEqual(await shown(), ["app#1", "app#2", "lib#3"]);
  const was = rev();
  assert.equal((await call("/api/repo", { repo: "me/app", hidden: true })).status, 200);
  assert.deepEqual(await shown(), ["app#2", "lib#3"]);
  assert.deepEqual(await shown(2), ["app#1", "app#2"], "nobody else is affected");
  assert.ok(rev() > was, "other open pages are told");
  const page = await (await call("/")).text();
  assert.match(page, /data-show="me\/app"/);
  assert.match(page, /<small>1 hidden<\/small>/);
  await call("/api/repo", { repo: "me/app", hidden: false });
  assert.deepEqual(await shown(), ["app#1", "app#2", "lib#3"]);
  assert.doesNotMatch(await (await call("/")).text(), /data-show=/);
});

test("with every repo hidden the way back is still on the page", async () => {
  const { call, shown } = setup();
  await call("/api/repo", { repo: "me/lib", hidden: true });
  await call("/api/repo", { repo: "me/app", hidden: true });
  assert.deepEqual(await shown(), ["app#2"]);
  const page = await (await call("/")).text();
  assert.match(page, /data-page="repos"/); assert.match(page, /data-show="me\/lib"/);
});

test("hiding is refused without a sign-in, the page's header, a proper request and a repo of one's own", async () => {
  const { call, db } = setup(), ask = { repo: "me/app", hidden: true };
  assert.equal((await call("/api/repo", ask, 0)).status, 401);
  assert.equal((await call("/api/repo", ask, 1, {})).status, 403);
  assert.equal((await call("/api/repo", { repo: "me", hidden: true })).status, 400);
  assert.equal((await call("/api/repo", { repo: "me/app", hidden: "yes" })).status, 400);
  assert.equal((await call("/api/repo", { repo: "me/lib", hidden: true }, 2)).status, 404);
  assert.equal((db.prepare("SELECT SUM(hidden) AS n FROM repos").get() as { n: number }).n, 0);
});

test("signing in again keeps a repo hidden", async () => {
  const { call, env, shown } = setup();
  await call("/api/repo", { repo: "me/app", hidden: true });
  await saveAccess(env, 1, [{ id: 9, repos: ["app", "lib"].map((name) => ({ owner: "me", name, canWrite: true, canMerge: true })) }] as never);
  assert.deepEqual(await shown(), ["app#2", "lib#3"]);
});

test("the page still opens on a database without the new column", async () => {
  const { shown } = setup(readdirSync("migrations").sort().filter((f) => f < "0009"));
  assert.deepEqual(await shown(), ["app#1", "app#2", "lib#3"]);
});

test("an AI is not given a hidden repo's cards, unless they are urgent or it asks for that repo", () => {
  const card = (repo: string, number: number, labels = "[]") => ({ host: "github", owner: "me", repo, number, is_pr: 0, title: "t", url: "u", labels, kind: "issue", created_at: "2026-01-01" });
  const all = allCards([], [card("app", 1), card("app", 2, '["urgent"]'), card("lib", 3)] as never, "me", ["urgent"]);
  const list = (a: object) => { const p = listArgs(a); assert.ok(typeof p !== "string"); return listCards(all, p, ["me/app"]); };
  assert.deepEqual(list({}).cards.map((c) => c.number), [2, 3]);
  assert.deepEqual(list({}).hidden_repos, ["me/app"]);
  assert.deepEqual(list({ repo: "me/app" }).cards.map((c) => c.number).sort(), [1, 2]);
});
