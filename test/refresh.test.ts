import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { generateKeyPairSync } from "node:crypto";
import worker from "../src/index.ts";
import { signSession } from "../src/lib/crypto.ts";

const pem = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();

function setup(checked = "datetime('now')") {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync("migrations").sort()) db.exec(readFileSync(`migrations/${f}`, "utf8"));
  const stmt = (sql: string, args: unknown[] = []) => {
    const exec = () => { const st = db.prepare(sql); return /^\s*SELECT/i.test(sql) ? { results: st.all(...(args as never[])), meta: { changes: 0 } } : { results: [], meta: { changes: Number(st.run(...(args as never[])).changes) } }; };
    return { bind: (...a: unknown[]) => stmt(sql, a), run: async () => exec(), all: async () => exec(), first: async () => exec().results[0] ?? null, exec };
  };
  const DB = { prepare: (sql: string) => stmt(sql), batch: async (l: { exec: () => unknown }[]) => l.map((s) => s.exec()) };
  db.exec("INSERT INTO users (id, login) VALUES (1, 'me'), (2, 'other')");
  db.exec(`INSERT INTO installations (user_id, installation_id, checked_at) VALUES (1, 9, ${checked}), (2, 8, datetime('now'))`);
  db.exec("INSERT INTO repos (user_id, owner, name, installation_id, can_write) VALUES (1, 'me', 'app', 9, 1), (2, 'other', 'x', 8, 1)");
  const calls: string[] = [];
  const open = { prs: 0 }; // PRs open on GitHub, next to issue 5
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const p = new URL(String(input)).pathname; calls.push(p);
    if (p.endsWith("/access_tokens")) return Response.json({ token: "t" });
    if (p === "/installation/repositories") return Response.json({ repositories: [{ name: "app", owner: { login: "me" } }] });
    const pr = /\/pulls\/(\d+)$/.exec(p);
    if (pr) return Response.json({ number: Number(pr[1]), head: { sha: "a" }, base: { ref: "main" }, mergeable_state: "clean", additions: 1, deletions: 0, changed_files: 1, requested_reviewers: [] });
    if (p.endsWith("/check-runs")) return Response.json({ total_count: 0, check_runs: [] });
    if (p.endsWith("/status")) return Response.json({ state: "success", total_count: 0, statuses: [] });
    if (/\/(reviews|comments)$/.test(p)) return Response.json([]);
    const prs = Array.from({ length: open.prs }, (_, i) => ({ number: 10 + i, title: "PR", html_url: "https://github.com/me/app/pull/" + (10 + i), created_at: "2026-01-02", labels: [], pull_request: {} }));
    return Response.json([{ number: 5, title: "New", html_url: "https://github.com/me/app/issues/5", created_at: "2026-01-01", labels: [] }, ...prs]);
  }) as typeof fetch;
  const env = { DB, GITHUB_APP_ID: "1", GITHUB_APP_PRIVATE_KEY: pem, SESSION_SECRET: "s" } as never;
  const press = async (h: Record<string, string> = { "x-sente": "1" }, signedIn = true) => {
    const cookie = signedIn ? "sente=" + await signSession("s", { uid: 1, login: "me", exp: Date.now() + 1e6 }) : "";
    return worker.fetch(new Request("https://s.example/api/refresh", { method: "POST", headers: { cookie, ...h } }) as never, env, {} as never);
  };
  return { db, press, calls, open };
}

test("the button reads the person's own repos at once, and not again within a minute", async () => {
  const { db, press, calls } = setup();
  const r = await press();
  assert.deepEqual([r.status, await r.json()], [200, { ok: true, done: true }]);
  assert.equal((db.prepare("SELECT title FROM cards WHERE user_id = 1").get() as { title: string }).title, "New");
  assert.ok(calls.length && !calls.some((c) => c.includes("/other/") || c.includes("/installations/8/")));
  calls.length = 0;
  assert.equal((await press()).status, 429);
  assert.deepEqual(calls, []);
  db.exec("UPDATE users SET sync_tried_at = datetime('now', '-61 seconds')");
  assert.equal((await press()).status, 200);
});

test("the button needs a signed-in person, the page's own header and a recent repo check", async () => {
  const { press, calls } = setup();
  assert.equal((await press({ "x-sente": "1" }, false)).status, 401);
  assert.equal((await press({})).status, 403);
  const old = setup("datetime('now', '-8 days')");
  assert.equal((await old.press()).status, 401);
  assert.deepEqual([...calls, ...old.calls], []);
});

test("the button says everything is up to date only once every open PR's state was read too", async () => {
  const { db, press, open } = setup();
  open.prs = 5;
  const again = async () => { db.exec("UPDATE users SET sync_tried_at = NULL"); return (await (await press()).json() as { done: boolean }).done; };
  const read = () => (db.prepare("SELECT COUNT(*) AS n FROM pr_status WHERE merge_state = 'clean'").get() as { n: number }).n;
  assert.equal(await again(), false); assert.equal(read(), 0); // the scan has only just found the PRs
  assert.equal(await again(), false); assert.equal(read(), 4);
  assert.equal(await again(), true); assert.equal(read(), 5);
});
