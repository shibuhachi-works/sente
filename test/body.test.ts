import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { generateKeyPairSync } from "node:crypto";
import worker from "../src/index.ts";
import { signSession } from "../src/lib/crypto.ts";
import { BODY_MAX, trimBody } from "../src/lib/body.ts";
import { APP_JS, homeBody } from "../src/lib/page.ts";
import { groupRows, type PrRow } from "../src/lib/prlist.ts";

test("trimBody: comments go, everything else stays as it was typed", () => {
  assert.deepEqual(trimBody("<!-- a\nb -->\r\n<b>x</b> [l](https://example.com)<!--c-->\r\ny"), { text: "<b>x</b> [l](https://example.com)\ny", cut: false });
  assert.equal(trimBody("a <!-- never closed").text, "a <!-- never closed");
});

test("trimBody: no description, or only comments, is empty", () => {
  for (const b of [null, undefined, "", " \n", "<!-- x -->"]) assert.deepEqual(trimBody(b), { text: "", cut: false });
});

test("trimBody: a long description is cut and says so, never inside one character", () => {
  assert.deepEqual(trimBody("a".repeat(BODY_MAX)), { text: "a".repeat(BODY_MAX), cut: false });
  assert.deepEqual(trimBody("a".repeat(BODY_MAX + 1)), { text: "a".repeat(BODY_MAX), cut: true });
  assert.deepEqual(trimBody("a".repeat(BODY_MAX - 1) + "😀"), { text: "a".repeat(BODY_MAX - 1), cut: true });
});

const TEXT = "Why: <img src=x onerror=alert(1)> SECRET-WORDS";

async function setup({ permission = "read", body = TEXT as string | null, checked = "now", moved = false } = {}) {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync("migrations").sort()) db.exec(readFileSync(`migrations/${f}`, "utf8"));
  const stmt = (sql: string, args: unknown[] = []) => ({
    bind: (...a: unknown[]) => stmt(sql, a),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...(args as never[])).changes) } }),
    all: async () => ({ results: db.prepare(sql).all(...(args as never[])) }),
    first: async () => db.prepare(sql).get(...(args as never[])) ?? null,
  });
  db.exec("INSERT INTO users (id, login) VALUES (1, 'me'), (2, 'other')");
  db.exec(`INSERT INTO installations (user_id, installation_id, checked_at) VALUES (1, 9, datetime('${checked}')), (2, 9, datetime('now'))`);
  db.exec("INSERT INTO repos (user_id, owner, name, installation_id, can_write) VALUES (1, 'me', 'app', 9, 0), (2, 'other', 'app', 9, 1)");
  db.exec("INSERT INTO cards (user_id, owner, repo, number, is_pr, title, url, created_at) VALUES (1, 'me', 'app', 7, 1, 'p', 'u', 'x'), (1, 'me', 'app', 8, 0, 'i', 'u', 'x'), (2, 'other', 'app', 5, 0, 'o', 'u', 'x')");
  const calls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const p = new URL(String(input)).pathname;
    calls.push(p);
    if (p.endsWith("/access_tokens")) return Response.json({ token: "t" });
    if (p === "/repos/me/app/collaborators/me/permission") return Response.json({ permission });
    if (/^\/repos\/[a-z]+\/app\/issues\/\d+$/.test(p)) {
      // As fetch does: a redirect is only handed back when the caller asked not to follow it.
      if (moved && init?.redirect === "manual") return new Response(null, { status: 301, headers: { location: "https://api.github.com/repositories/2/issues/1" } });
      return Response.json({ body });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const env = { DB: { prepare: (sql: string) => stmt(sql) }, SESSION_SECRET: "s".repeat(32), GITHUB_APP_ID: "1", GITHUB_APP_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString() } as never;
  const cookie = "sente=" + (await signSession("s".repeat(32), { uid: 1, login: "me", exp: Date.now() + 60_000 }));
  const open = (key: string, headers: Record<string, string> = { cookie, "x-sente": "1" }) => worker.fetch(new Request("https://sente.test/api/body", {
    method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ key }),
  }) as never, env, { waitUntil() {} } as never);
  const dump = () => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[])
    .map(({ name }) => JSON.stringify(db.prepare(`SELECT * FROM "${name}"`).all())).join("\n");
  const asked = () => calls.some((c) => c.includes("/issues/"));
  return { open, calls, cookie, dump, asked };
}

test("the description of the person's own PR or issue comes back as it was typed, and is not stored anywhere", async () => {
  const t = await setup();
  const before = t.dump();
  for (const key of ["github:me/app#7", "github:me/app#8"]) {
    const r = await t.open(key);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("cache-control"), "no-store");
    assert.match(r.headers.get("content-type") ?? "", /^application\/json/);
    assert.deepEqual(await r.json(), { text: TEXT, cut: false });
  }
  assert.equal(t.dump(), before);
  assert.ok(!t.dump().includes("SECRET-WORDS"));
});

test("a long description says it was cut, and none is an empty text", async () => {
  const long = (await (await (await setup({ body: "x".repeat(BODY_MAX + 5) })).open("github:me/app#8")).json()) as { text: string; cut: boolean };
  assert.equal(long.text.length, BODY_MAX);
  assert.equal(long.cut, true);
  assert.deepEqual(await (await (await setup({ body: null })).open("github:me/app#8")).json(), { text: "", cut: false });
});

test("another person's card, or one not on the list, answers 410 without asking GitHub", async () => {
  const t = await setup();
  assert.equal((await t.open("github:other/app#5")).status, 410);
  assert.equal((await t.open("github:me/app#99")).status, 410);
  assert.deepEqual(t.calls, []);
});

test("no description of a repo the person cannot read right now, or whose access was last checked too long ago", async () => {
  const none = await setup({ permission: "none" });
  assert.equal((await none.open("github:me/app#8")).status, 403);
  assert.equal(none.asked(), false);
  const old = await setup({ checked: "now', '-8 days" });
  assert.equal((await old.open("github:me/app#8")).status, 401);
  assert.deepEqual(old.calls, []);
});

test("an issue moved to another repo is not followed there", async () => {
  const r = await (await setup({ moved: true })).open("github:me/app#8");
  assert.equal(r.status, 502);
  assert.ok(!(await r.text()).includes("SECRET-WORDS"));
});

test("no description without signing in or without the page's header", async () => {
  const t = await setup();
  assert.equal((await t.open("github:me/app#8", { "x-sente": "1" })).status, 401);
  assert.equal((await t.open("github:me/app#8", { cookie: t.cookie })).status, 403);
  assert.deepEqual(t.calls, []);
});

test("every card has the Description button, and the script puts the text in as text", () => {
  const pr = { host: "github", owner: "o", repo: "r", number: 1, title: "t", url: "https://github.com/o/r/pull/1", labels: "[]", created_at: "2026-01-01" } as PrRow;
  const card = { host: "github", owner: "o", repo: "r", number: 5, is_pr: 0, title: "t", url: "https://github.com/o/r/issues/5", labels: "[]", kind: "issue" };
  const out = homeBody("ja", { login: "me", uid: 1, groups: groupRows([pr]), cards: [card] } as never);
  assert.equal(out.match(/data-body aria-expanded="false">説明</g)?.length, 2);
  assert.equal(out.match(/<div class="body" hidden>/g)?.length, 2);
  assert.doesNotMatch(APP_JS, /innerHTML|insertAdjacentHTML|outerHTML/);
});
