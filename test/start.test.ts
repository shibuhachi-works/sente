import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker from "../src/index.ts";
import { signSession } from "../src/lib/crypto.ts";
import { DICT } from "../src/lib/i18n.ts";

/** One signed-in person with the given rows, and the page they get. */
async function page(rows: string[], vars: Record<string, string> = { GITHUB_APP_SLUG: "example-app" }, lang: "en" | "ja" = "en") {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync("migrations").sort()) db.exec(readFileSync(`migrations/${f}`, "utf8"));
  db.exec("INSERT INTO users (id, login) VALUES (1, 'me')");
  for (const r of rows) db.exec(r);
  const stmt = (sql: string, args: unknown[] = []) => ({
    bind: (...a: unknown[]) => stmt(sql, a),
    all: async () => ({ results: db.prepare(sql).all(...(args as never[])) }),
    first: async () => db.prepare(sql).get(...(args as never[])) ?? null,
  });
  globalThis.fetch = (async (u: unknown) => { throw new Error(`called ${String(u)}`); }) as typeof fetch; // GitHub is never touched
  const cookie = `sente=${await signSession("s", { uid: 1, login: "me", exp: Date.now() + 1e6 })}; sente_lang=${lang}`;
  const r = await worker.fetch(new Request("https://s.example/", { headers: { cookie } }) as never, { DB: { prepare: stmt }, SESSION_SECRET: "s", ...vars } as never, {} as never);
  assert.equal(r.status, 200);
  return (await r.text()).replace(/<script[\s\S]*?<\/script>/g, "").replace(/&#39;/g, "'");
}

const INST = "INSERT INTO installations (user_id, installation_id, checked_at) VALUES (1, 9, datetime('now'))";
const repo = (name: string, synced: boolean, inst = 9) => `INSERT INTO repos (user_id, owner, name, installation_id, synced_at) VALUES (1, 'me', '${name}', ${inst}, ${synced ? "datetime('now')" : "NULL"})`;
const CARD = "INSERT INTO cards (user_id, owner, repo, number, is_pr, title, url, labels, kind, created_at) VALUES (1, 'me', 'app', 1, 0, 't', 'u', '[]', 'issue', '2026-01-01')";
const LINK = 'href="https://github.com/apps/example-app/installations/new"';

/** Exactly one of the four pages: a title of the start card, or the usual page's words for no cards. */
function only(html: string, want: "install" | "repos" | "loading" | "usual", lang: "en" | "ja" = "en") {
  const t = DICT[lang], marks = { install: t.start.installTitle, repos: t.start.reposTitle, loading: `<h2>${t.start.loadingTitle}</h2>`, usual: t.noPrs };
  for (const [k, w] of Object.entries(marks)) assert.equal(html.includes(w), k === want, `${lang}: ${k}`);
}

test("without cards, each of the four reasons has its own page, in every language", async () => {
  for (const lang of ["en", "ja"] as const) {
    const at = (rows: string[]) => page(rows, undefined, lang);
    only(await at([]), "install", lang);
    only(await at([INST]), "repos", lang);
    only(await at([INST, repo("app", false), repo("lib", false)]), "loading", lang);
    only(await at([INST, repo("app", true)]), "usual", lang);
  }
});

test("the install and repo pages link to the App and to signing in again; the loading page does not", async () => {
  for (const rows of [[], [INST]]) {
    const html = await page(rows);
    assert.ok(html.includes(LINK)); assert.ok(html.includes('href="/auth/login"')); assert.ok(html.includes(DICT.en.start.then));
    assert.ok(!html.includes('id="sync"'), "nothing to update yet");
  }
  const loading = await page([INST, repo("app", false)]);
  assert.ok(!loading.includes(LINK)); assert.ok(loading.includes('id="sync"'));
});

test("without the App's name, or with one that is not a name, there are words but no link", async () => {
  for (const vars of [{}, { GITHUB_APP_SLUG: "" }, { GITHUB_APP_SLUG: "a/../b" }] as Record<string, string>[]) {
    for (const [rows, want] of [[[], "install"], [[INST], "repos"]] as const) {
      const html = await page([...rows], vars);
      only(html, want);
      assert.ok(!html.includes("github.com/apps/")); assert.ok(html.includes(DICT.en.start.then));
    }
  }
});

test("one repo read is enough for the usual page, and so is a card that came before the first read", async () => {
  only(await page([INST, repo("app", true), repo("lib", false)]), "usual");
  const early = await page([INST, repo("app", false), CARD]);
  only(early, "usual");
  assert.ok(early.includes('data-k="github:me/app#1"'));
});

test("repos of an installation not checked lately do not count", async () => {
  const old = "INSERT INTO installations (user_id, installation_id, checked_at) VALUES (1, 8, datetime('now', '-30 days'))";
  only(await page([INST, old, repo("app", true, 8)]), "repos");
});
