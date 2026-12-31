import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker from "../src/index.ts";
import { REFUSED } from "../src/lib/preview.ts";

function fakeD1() {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync("migrations").sort()) db.exec(readFileSync(`migrations/${f}`, "utf8"));
  let batches = 0;
  const stmt = (sql: string, args: unknown[] = []) => ({
    bind: (...a: unknown[]) => stmt(sql, a),
    all: async () => ({ results: db.prepare(sql).all(...(args as never[])) }),
    first: async () => db.prepare(sql).get(...(args as never[])) ?? null,
    run: async () => db.prepare(sql).run(...(args as never[])),
    _exec: () => db.prepare(sql).run(...(args as never[])),
  });
  const DB = { prepare: (sql: string) => stmt(sql), batch: async (l: { _exec: () => unknown }[]) => { batches++; return l.map((s) => s._exec()); } };
  return { db, DB, batches: () => batches };
}

// No secrets at all, as in a real preview, and any request to the outside fails the test.
function setup(vars: Record<string, string> = { PREVIEW: "1", URGENT_LABELS: "urgent" }) {
  const d = fakeD1();
  globalThis.fetch = (async (u: unknown) => { throw new Error(`a preview called ${String(u)}`); }) as typeof fetch;
  const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = { "x-sente": "1" }) =>
    worker.fetch(new Request(`https://p.example${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }) as never, { ...vars, DB: d.DB } as never, {} as never);
  return { ...d, call };
}

test("a preview shows the made-up cards without signing in, and says so", async () => {
  const { call, batches } = setup();
  const page = await (await call("GET", "/")).text();
  assert.match(page, /class="pvw"/);
  for (const g of ["ready", "fix", "waiting", "other"]) assert.match(page, new RegExp(`data-f="${g}"`), g);
  for (const m of ["todo", "hold", "wait"]) assert.match(page, new RegExp(`data-m="${m}" data-w`), m);
  assert.match(page, /data-ff="urgent"/); assert.match(page, /data-ff="mine"/);
  assert.match(page, /data-show="sample\/old-site"/); assert.doesNotMatch(page, /data-k="github:sample\/old-site/);
  assert.doesNotMatch(page, /avatars\.githubusercontent\.com\/u\//);
  await call("GET", "/");
  assert.equal(batches(), 1, "a second visit writes nothing");
});

test("a preview's buttons answer but save nothing and never call GitHub", async () => {
  const { call, db } = setup();
  await call("GET", "/");
  const all = () => JSON.stringify([db.prepare("SELECT * FROM cards").all(), db.prepare("SELECT * FROM history").all()]);
  const before = all();
  const key = "github:sample/shop#12";
  assert.equal((await call("POST", "/api/mark", { key, mark: "hold" })).status, 200);
  assert.equal((await call("POST", "/api/merge", { key, sha: "a".repeat(40) })).status, 200);
  assert.equal((await call("POST", "/api/close", { key: "github:sample/shop#30", reason: "completed" })).status, 200);
  const diff = await (await call("POST", "/api/files", { key })).json() as { files: unknown[] };
  assert.ok(diff.files.length > 1);
  const body = await (await call("POST", "/api/body", { key: "github:sample/shop#30" })).json() as { text: string };
  assert.ok(body.text.includes("<b>") && !body.text.includes("<!--"));
  assert.equal((await call("POST", "/api/body", { key: "github:real/repo#1" })).status, 404);
  assert.equal((await call("POST", "/api/merge", { key: `github:sample/blog#${REFUSED}`, sha: "a".repeat(40) })).status, 409);
  assert.equal((await call("POST", "/api/mark", { key: "github:real/repo#1", mark: "hold" })).status, 404);
  assert.equal((await call("POST", "/api/mark", { key, mark: "hold" }, {})).status, 403);
  assert.match(await (await call("GET", "/account/delete")).text(), /class="pvw"/);
  assert.equal((await call("POST", "/account/delete")).headers.get("location"), "/account/deleted");
  assert.equal((await call("GET", "/account/deleted")).status, 200);
  assert.equal(all(), before);
});

test("sign-in, the webhook and the cron do nothing in a preview", async () => {
  const { call, DB } = setup();
  assert.equal((await call("GET", "/auth/login")).headers.get("location"), "/");
  assert.equal((await call("GET", "/auth/callback?code=x&state=y")).status, 404);
  assert.equal((await call("POST", "/webhook", {})).status, 404);
  assert.match(await (await call("GET", "/auth/logout")).text(), /class="land"/);
  await worker.scheduled({} as never, { PREVIEW: "1", DB } as never);
});

test("without PREVIEW the made-up cards are never shown", async () => {
  for (const vars of [{ SESSION_SECRET: "s" }, { SESSION_SECRET: "s", PREVIEW: "0" }]) {
    const { call, db } = setup(vars as never);
    const page = await (await call("GET", "/")).text();
    assert.match(page, /class="land"/); assert.doesNotMatch(page, /class="pvw"/);
    assert.equal((await call("POST", "/api/mark", { key: "github:sample/shop#12", mark: "hold" })).status, 401);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM cards").get()!.n, 0);
  }
});

test("the settings keep previews away from production", () => {
  const read = (f: string) => JSON.parse(readFileSync(f, "utf8").replace(/^\s*\/\/.*$/gm, ""));
  const w = read("wrangler.jsonc"), m = read("wrangler.preview-migrations.jsonc");
  assert.equal(w.vars?.PREVIEW, undefined);
  assert.equal(w.previews.vars.PREVIEW, "1");
  assert.notEqual(w.previews.d1_databases[0].database_id, w.d1_databases[0].database_id);
  assert.equal(m.d1_databases[0].database_id, w.previews.d1_databases[0].database_id);
});
