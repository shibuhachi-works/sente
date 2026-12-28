import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { generateKeyPairSync } from "node:crypto";
import { saveAccess, syncUser } from "../src/index.ts";
import { Budget } from "../src/lib/github.ts";

// A small stand-in for D1 on top of node:sqlite, enough for syncUser.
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

// Issues numbered 1..n, oldest first; `closed` holds numbers closed later, with the time they closed.
function fakeGitHub(n: number) {
  const closed = new Map<number, string>();
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const u = new URL(String(input));
    if (u.pathname.endsWith("/access_tokens")) return Response.json({ token: "t" });
    if (u.pathname === "/installation/repositories") return Response.json({ repositories: [{ name: "big", owner: { login: "me" } }] });
    const page = Number(u.searchParams.get("page"));
    const all = Array.from({ length: n }, (_, k) => k + 1);
    const isClosed = u.searchParams.get("state") === "closed";
    const list = isClosed
      ? all.filter((x) => closed.has(x) && closed.get(x)! >= u.searchParams.get("since")!).sort((a, b) => closed.get(a)!.localeCompare(closed.get(b)!) || a - b)
      : all.filter((x) => !closed.has(x));
    const slice = list.slice((page - 1) * 100, page * 100);
    return Response.json(slice.map((x) => ({ number: x, title: "t", html_url: `https://github.com/me/big/issues/${x}`, created_at: "2026-01-01", labels: [], ...(isClosed ? { updated_at: closed.get(x) } : {}) })));
  }) as typeof fetch;
  let tick = 0;
  // Each closure gets its own second, so the update times are distinct and in order.
  const stamp = () => new Date(Date.now() + 1000 + 1000 * tick++).toISOString().replace(/\.\d+Z$/, "Z");
  return { close: (x: number) => closed.set(x, stamp()), closeAt: (x: number, at: string) => closed.set(x, at), reopen: (x: number) => closed.delete(x) };
}

function setup() {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const { db, DB } = fakeD1();
  db.exec("INSERT INTO users (id, login) VALUES (1, 'me')");
  db.exec("INSERT INTO installations (user_id, installation_id, checked_at) VALUES (1, 9, datetime('now'))");
  db.exec("INSERT INTO repos (user_id, owner, name, installation_id, can_write) VALUES (1, 'me', 'big', 9, 1)");
  const env = { DB, GITHUB_APP_ID: "1", GITHUB_APP_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString() } as never;
  const numbers = () => (db.prepare("SELECT number FROM cards ORDER BY number").all() as { number: number }[]).map((r) => r.number);
  return { db, env, numbers };
}

test("a repo bigger than one run's budget finishes over several runs, and only then replaces the cards", async () => {
  const { db, env, numbers } = setup();
  db.exec("INSERT INTO cards (user_id, owner, repo, number, title, url, created_at) VALUES (1, 'me', 'big', 999999, 'old', 'u', 'x')");
  fakeGitHub(1250); // 13 pages
  let runs = 0, done = false;
  while (!done && runs < 10) {
    runs++;
    done = (await syncUser(env, 1, new Budget(6))).done;
    if (!done) assert.deepEqual(numbers(), [999999], "the old copy stays until every page is read");
  }
  assert.equal(done, true);
  assert.ok(runs > 1);
  assert.equal(numbers().length, 1250);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM cards_stage").get() as { n: number }).n, 0);
  const r = db.prepare("SELECT scan_started_at, lease_until FROM repos").get() as Record<string, unknown>;
  assert.equal(r.scan_started_at, null);
  assert.equal(r.lease_until, null);
});

test("an issue closed between runs is dropped and the next open one is not skipped", async () => {
  const { env, numbers } = setup();
  const gh = fakeGitHub(150);
  // Run 1: token, repo list, page 1, then the budget runs out.
  assert.equal((await syncUser(env, 1, new Budget(3))).done, false);
  gh.close(1);
  assert.equal((await syncUser(env, 1, new Budget(45))).done, true);
  const got = numbers();
  assert.equal(got.includes(1), false);
  assert.equal(got.includes(101), true);
  assert.equal(got.length, 149);
});

test("a repo another sync holds is skipped, not synced twice", async () => {
  const { db, env, numbers } = setup();
  fakeGitHub(150);
  await syncUser(env, 1, new Budget(3)); // leaves a scan under way
  db.exec("UPDATE repos SET lease_until = datetime('now', '+5 minutes')");
  assert.equal((await syncUser(env, 1, new Budget(45))).synced, 0);
  assert.deepEqual(numbers(), []);
  db.exec("UPDATE repos SET lease_until = NULL");
  await syncUser(env, 1, new Budget(45));
  assert.equal(numbers().length, 150);
});

test("an older issue reopened mid-scan does not stall the scan", async () => {
  const { env, numbers } = setup();
  const gh = fakeGitHub(250);
  gh.close(1);
  assert.equal((await syncUser(env, 1, new Budget(3))).done, false); // stages #2-#101
  gh.reopen(1);
  assert.equal((await syncUser(env, 1, new Budget(45))).done, true);
  assert.equal(numbers().length >= 249, true);
});

test("sync stops within the D1 allowance and carries on next run", async () => {
  const { env, numbers } = setup();
  fakeGitHub(1250);
  const db = new Budget(4);
  const r = await syncUser(env, 1, new Budget(45), db);
  assert.equal(r.done, false);
  assert.equal(db.left, 0);
  let runs = 0;
  while (!(await syncUser(env, 1, new Budget(45), new Budget(40))).done && runs++ < 10);
  assert.equal(numbers().length, 1250);
});

test("a mark made while a scan is under way survives the swap", async () => {
  const { db, env } = setup();
  fakeGitHub(150);
  await syncUser(env, 1, new Budget(3)); // stages #1-#100
  db.exec(`UPDATE cards_stage SET labels = '["cc-hold"]' WHERE number = 1`); // what /api/mark now also does
  await syncUser(env, 1, new Budget(45));
  assert.equal((db.prepare("SELECT labels FROM cards WHERE number = 1").get() as { labels: string }).labels, '["cc-hold"]');
});

test("each sync marks when it was tried, also with no repos", async () => {
  const { db, env } = setup();
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const u = new URL(String(input));
    if (u.pathname.endsWith("/access_tokens")) return Response.json({ token: "t" });
    return Response.json({ repositories: [] });
  }) as typeof fetch;
  await syncUser(env, 1, new Budget(45));
  assert.notEqual((db.prepare("SELECT sync_tried_at FROM users").get() as { sync_tried_at: string | null }).sync_tried_at, null);
});

test("many closures after a scan started are worked through across runs", async () => {
  const { env, numbers } = setup();
  const gh = fakeGitHub(1000);
  assert.equal((await syncUser(env, 1, new Budget(3))).done, false); // stages #1-#100
  for (let x = 1; x <= 700; x++) gh.close(x); // 7 pages of closures
  let runs = 0;
  while (!(await syncUser(env, 1, new Budget(5))).done && runs++ < 20);
  assert.ok(runs < 20, "finishes");
  const got = numbers();
  assert.equal(got.length, 300);
  assert.equal(got[0], 701);
});

test("login keeps only the repos the user can reach, per installation, and drops the rest with their cards", async () => {
  const { db, env } = setup();
  db.exec("INSERT INTO repos (user_id, owner, name, installation_id, can_write) VALUES (1, 'org', 'gone', 9, 1)");
  db.exec("INSERT INTO cards (user_id, owner, repo, number, title, url, created_at) VALUES (1, 'org', 'gone', 1, 't', 'u', 'x')");
  await saveAccess(env, 1, [
    { id: 9, repos: [{ owner: "me", name: "big", canWrite: true }] },
    { id: 12, repos: [{ owner: "org", name: "readonly", canWrite: false }] },
  ]);
  const repos = db.prepare("SELECT owner, name, installation_id, can_write FROM repos ORDER BY name").all();
  assert.deepEqual(repos.map((r) => ({ ...r })), [
    { owner: "me", name: "big", installation_id: 9, can_write: 1 },
    { owner: "org", name: "readonly", installation_id: 12, can_write: 0 },
  ]);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM cards WHERE repo = 'gone'").get() as { n: number }).n, 0);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM installations").get() as { n: number }).n, 2);
});

test("an installation whose list could not be read keeps its earlier repos", async () => {
  const { db, env } = setup();
  await saveAccess(env, 1, [{ id: 9, repos: null }]);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM repos WHERE name = 'big'").get() as { n: number }).n, 1);
});

test("a repo removed from the installation is dropped at the next sync", async () => {
  const { db, env } = setup();
  db.exec("INSERT INTO repos (user_id, owner, name, installation_id, can_write) VALUES (1, 'me', 'removed', 9, 1)");
  fakeGitHub(5);
  await syncUser(env, 1, new Budget(45));
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM repos WHERE name = 'removed'").get() as { n: number }).n, 0);
});

test("a login that could not read an installation does not renew its old permissions", async () => {
  const { db, env } = setup();
  db.exec("UPDATE installations SET checked_at = datetime('now', '-6 days')");
  await saveAccess(env, 1, [{ id: 9, repos: null }]);
  const r = db.prepare("SELECT checked_at >= datetime('now', '-1 days') AS renewed FROM installations").get() as { renewed: number };
  assert.equal(r.renewed, 0);
  await saveAccess(env, 1, [{ id: 9, repos: [{ owner: "me", name: "big", canWrite: true }] }]);
  const r2 = db.prepare("SELECT checked_at >= datetime('now', '-1 days') AS renewed FROM installations").get() as { renewed: number };
  assert.equal(r2.renewed, 1);
});

test("installations whose check is too old are not synced", async () => {
  const { db, env } = setup();
  db.exec("UPDATE installations SET checked_at = datetime('now', '-8 days')");
  fakeGitHub(5);
  assert.equal((await syncUser(env, 1, new Budget(45))).synced, 0);
});

test("installations take turns when one run cannot cover them all", async () => {
  const { db, env } = setup();
  db.exec("INSERT INTO installations (user_id, installation_id, checked_at) VALUES (1, 12, datetime('now'))");
  const tokensFor: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const u = new URL(String(input));
    const m = /\/app\/installations\/(\d+)\/access_tokens/.exec(u.pathname);
    if (m) { tokensFor.push(m[1]); return Response.json({ token: "t" }); }
    if (u.pathname === "/installation/repositories") return Response.json({ repositories: [{ name: "big", owner: { login: "me" } }] });
    return Response.json([]);
  }) as typeof fetch;
  await syncUser(env, 1, new Budget(1)); // only a token for the first one
  db.exec("UPDATE installations SET sync_tried_at = datetime(sync_tried_at, '-1 minutes') WHERE sync_tried_at IS NOT NULL");
  await syncUser(env, 1, new Budget(1));
  assert.deepEqual(tokensFor, ["9", "12"]);
});

test("cards are stored with their host, and GitHub's sync and login leave another host's rows alone", async () => {
  const { db, env } = setup();
  // Same owner, repo and number as a GitHub card, but from another host: the host keeps them apart.
  db.exec("INSERT INTO repos (user_id, host, owner, name) VALUES (1, 'other', 'me', 'big')");
  db.exec("INSERT INTO cards (user_id, host, owner, repo, number, title, url, created_at) VALUES (1, 'other', 'me', 'big', 1, 'theirs', 'u', 'x')");
  fakeGitHub(3);
  assert.equal((await syncUser(env, 1, new Budget(45))).done, true);
  const rows = db.prepare("SELECT host, number, title FROM cards ORDER BY host, number").all().map((r) => ({ ...r }));
  assert.deepEqual(rows, [
    { host: "github", number: 1, title: "t" }, { host: "github", number: 2, title: "t" }, { host: "github", number: 3, title: "t" },
    { host: "other", number: 1, title: "theirs" },
  ]);
  // A login with no GitHub installations left drops GitHub's repos only.
  await saveAccess(env, 1, []);
  assert.deepEqual(db.prepare("SELECT host FROM repos").all().map((r) => ({ ...r })), [{ host: "other" }]);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM cards WHERE host = 'other'").get() as { n: number }).n, 1);
});

test("sync reads the state of open PRs and keeps it with the card", async () => {
  const { db, env } = setup();
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const u = new URL(String(input));
    const p = u.pathname;
    if (p.endsWith("/access_tokens")) return Response.json({ token: "t" });
    if (p === "/installation/repositories") return Response.json({ repositories: [{ name: "big", owner: { login: "me" } }] });
    if (p === "/repos/me/big/issues" && u.searchParams.get("state") === "open") {
      return Response.json([{ number: 7, title: "Add list", html_url: "https://github.com/me/big/pull/7", created_at: "2026-01-01", labels: [], pull_request: {} }]);
    }
    if (p === "/repos/me/big/issues") return Response.json([]);
    if (p === "/repos/me/big/pulls/7") return Response.json({ state: "open", head: { sha: "abc" }, mergeable_state: "clean", review_comments: 0, additions: 12, deletions: 3, changed_files: 2 });
    if (p === "/repos/me/big/commits/abc/check-runs") return Response.json({ check_runs: [{ status: "completed", conclusion: "success" }] });
    if (p === "/repos/me/big/commits/abc/status") return Response.json({ state: "pending", total_count: 0 });
    if (p === "/repos/me/big/pulls/7/reviews") return Response.json([]);
    if (p === "/repos/me/big/issues/7/comments") return Response.json([{ user: { login: "chatgpt-codex-connector[bot]" }, body: "<!-- codex-review-state:v1 {\"code_review\":{\"commit_sha\":\"abc\",\"status\":\"completed\",\"has_unresolved_findings\":false}} -->" }]);
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  // First run copies the card; the next one reads its state.
  await syncUser(env, 1, new Budget(45));
  await syncUser(env, 1, new Budget(45));
  const st = { ...(db.prepare("SELECT host, number, head_sha, merge_state, checks, review, additions, deletions, changed_files FROM pr_status").get() as object) };
  assert.deepEqual(st, { host: "github", number: 7, head_sha: "abc", merge_state: "clean", checks: "pass", review: "ok", additions: 12, deletions: 3, changed_files: 2 });
});

test("a PR whose state cannot be read does not stop the card sync", async () => {
  const { db, env } = setup();
  db.exec("INSERT INTO cards (user_id, owner, repo, number, is_pr, title, url, created_at) VALUES (1, 'me', 'big', 7, 1, 't', 'u', 'x')");
  let issueReads = 0;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const u = new URL(String(input));
    const p = u.pathname;
    if (p.endsWith("/access_tokens")) return Response.json({ token: "t" });
    if (p === "/installation/repositories") return Response.json({ repositories: [{ name: "big", owner: { login: "me" } }] });
    if (p === "/repos/me/big/pulls/7") return Response.json({ state: "open", head: { sha: "abc" }, mergeable_state: "clean" });
    if (p === "/repos/me/big/commits/abc/check-runs") return new Response("forbidden", { status: 403 }); // permission not approved yet
    if (p === "/repos/me/big/issues" && u.searchParams.get("state") === "closed") return Response.json([]);
    if (p === "/repos/me/big/issues") { issueReads++; return Response.json([{ number: 7, title: "t", html_url: "https://github.com/me/big/pull/7", created_at: "2026-01-01", labels: [], pull_request: {} }]); }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  assert.equal((await syncUser(env, 1, new Budget(45))).done, true);
  assert.ok(issueReads > 0, "cards were still synced");
  const st = db.prepare("SELECT head_sha, merge_state FROM pr_status").get() as { head_sha: string; merge_state: string };
  assert.deepEqual({ ...st }, { head_sha: "", merge_state: "unreadable" });
});

test("a PR with more reviews than sente reads gets an unknown review verdict", async () => {
  const { prState, Budget: B } = await import("../src/lib/github.ts");
  const pages: number[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const u = new URL(String(input));
    const p = u.pathname;
    if (p === "/repos/me/big/pulls/7") return Response.json({ state: "open", head: { sha: "abc" }, mergeable_state: "clean" });
    if (p === "/repos/me/big/commits/abc/check-runs") return Response.json({ total_count: 0, check_runs: [] });
    if (p === "/repos/me/big/commits/abc/status") return Response.json({ state: "pending", total_count: 0 });
    if (p === "/repos/me/big/pulls/7/reviews") { pages.push(Number(u.searchParams.get("page"))); return Response.json(Array.from({ length: 100 }, () => ({ user: { login: "someone" }, commit_id: "old" }))); }
    if (p === "/repos/me/big/issues/7/comments") return Response.json([{ user: { login: "chatgpt-codex-connector[bot]" }, body: "<!-- codex-review-state:v1 {\"code_review\":{\"commit_sha\":\"abc\",\"status\":\"completed\",\"has_unresolved_findings\":false}} -->" }]);
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  const st = await prState("t", { owner: "me", name: "big" }, 7, new B(45));
  assert.equal(st.review, "unknown");
  assert.deepEqual(pages, [1, 2, 3]);
});

test("the bot's summary past the first page of comments is found", async () => {
  const { prState, Budget: B } = await import("../src/lib/github.ts");
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const u = new URL(String(input));
    const p = u.pathname;
    if (p === "/repos/me/big/pulls/7") return Response.json({ state: "open", head: { sha: "abc" }, mergeable_state: "clean" });
    if (p === "/repos/me/big/commits/abc/check-runs") return Response.json({ total_count: 0, check_runs: [] });
    if (p === "/repos/me/big/commits/abc/status") return Response.json({ state: "pending", total_count: 0 });
    if (p === "/repos/me/big/pulls/7/reviews") return Response.json([]);
    if (p === "/repos/me/big/issues/7/comments") {
      return Response.json(u.searchParams.get("page") === "1"
        ? Array.from({ length: 100 }, () => ({ user: { login: "someone" }, body: "hi" }))
        : [{ user: { login: "chatgpt-codex-connector[bot]" }, body: "<!-- codex-review-state:v1 {\"code_review\":{\"commit_sha\":\"abc\",\"status\":\"completed\",\"has_unresolved_findings\":false}} -->" }]);
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  assert.equal((await prState("t", { owner: "me", name: "big" }, 7, new B(45))).review, "ok");
});

test("a repo that fits in one page writes only the cards that changed", async () => {
  const { db, env, numbers } = setup();
  const gh = fakeGitHub(30);
  await syncUser(env, 1, new Budget(45));
  assert.equal(numbers().length, 30);
  db.exec("CREATE TEMP TABLE seen (n INTEGER)");
  for (const [name, ev] of [["u", "UPDATE"], ["i", "INSERT"], ["d", "DELETE"]]) {
    db.exec(`CREATE TEMP TRIGGER ${name} AFTER ${ev} ON cards BEGIN INSERT INTO seen VALUES (1); END`);
    db.exec(`CREATE TEMP TRIGGER s${name} AFTER ${ev} ON cards_stage BEGIN INSERT INTO seen VALUES (1); END`);
  }
  await syncUser(env, 1, new Budget(45));
  // Nothing changed on GitHub, so no card is written again, and nothing goes through the staging table.
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM seen").get() as { n: number }).n, 0);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM cards_stage").get() as { n: number }).n, 0);
  gh.close(5);
  await syncUser(env, 1, new Budget(45));
  assert.equal(numbers().includes(5), false);
  assert.equal(numbers().length, 29);
});

test("a repo bigger than one page changes only the cards that differ when the staged copy is swapped in", async () => {
  const { db, env, numbers } = setup();
  fakeGitHub(150);
  await syncUser(env, 1, new Budget(45));
  db.exec("UPDATE cards SET title = 'old' WHERE number = 7");
  db.exec("CREATE TEMP TABLE seen (n INTEGER)");
  db.exec("CREATE TEMP TRIGGER w AFTER UPDATE ON cards BEGIN INSERT INTO seen VALUES (new.number); END");
  db.exec("CREATE TEMP TRIGGER i AFTER INSERT ON cards BEGIN INSERT INTO seen VALUES (new.number); END");
  await syncUser(env, 1, new Budget(45));
  assert.deepEqual((db.prepare("SELECT n FROM seen").all() as { n: number }[]).map((r) => r.n), [7]);
  assert.equal(numbers().length, 150);
});

test("more than a page of closures in the same second are all taken out before the swap", async () => {
  const { env, numbers } = setup();
  const gh = fakeGitHub(350);
  // Token, repo list, pages 1 to 3, then the budget runs out.
  assert.equal((await syncUser(env, 1, new Budget(5))).done, false);
  const second = new Date(Date.now() + 5000).toISOString().replace(/\.\d+Z$/, "Z");
  for (let x = 1; x <= 250; x++) gh.closeAt(x, second);
  let done = false;
  for (let i = 0; i < 5 && !done; i++) done = (await syncUser(env, 1, new Budget(12))).done;
  assert.equal(done, true);
  assert.deepEqual(numbers(), Array.from({ length: 100 }, (_, k) => 251 + k));
});

test("a closure's deletion and its count are saved together or not at all", async () => {
  const { db, env } = setup();
  const gh = fakeGitHub(350);
  assert.equal((await syncUser(env, 1, new Budget(5))).done, false);
  gh.close(1); gh.close(2);
  const staged = () => (db.prepare("SELECT COUNT(*) AS n FROM cards_stage").get() as { n: number }).n;
  const shift = () => (db.prepare("SELECT closed_shift AS n FROM repos").get() as { n: number }).n;
  const before = staged();
  // Stop at every possible D1 allowance: whatever was cut off, the rows taken out always match the count.
  for (let left = 1; left < 30; left++) {
    await syncUser(env, 1, new Budget(4), new Budget(left));
    assert.equal(before - staged(), shift(), `allowance ${left}`);
    if (shift()) break;
  }
  assert.equal(shift(), 2);
});

/** One open PR (#7) whose merge state GitHub gives in turn from `states` (the last one repeats). Each page of open cards holds `perPage`. */
function unsettledPr(states: string[], heads: string[] = ["abc"], perPage = 1) {
  const t = setup();
  t.db.exec("INSERT INTO cards (user_id, owner, repo, number, is_pr, title, url, created_at) VALUES (1, 'me', 'big', 7, 1, 't', 'u', 'x')");
  let reads = 0, requests = 0;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    requests++;
    const u = new URL(String(input)), p = u.pathname;
    if (p.endsWith("/access_tokens")) return Response.json({ token: "t" });
    if (p === "/installation/repositories") return Response.json({ repositories: [{ name: "big", owner: { login: "me" } }] });
    if (p === "/repos/me/big/pulls/7") {
      const k = reads++;
      return Response.json({ state: "open", head: { sha: heads[Math.min(k, heads.length - 1)] }, mergeable_state: states[Math.min(k, states.length - 1)] });
    }
    if (p.endsWith("/check-runs")) return Response.json({ total_count: 1, check_runs: [{ status: "completed", conclusion: "success" }] });
    if (p.endsWith("/status")) return Response.json({ state: "pending", total_count: 0 });
    if (/\/(reviews|comments)$/.test(p) || u.searchParams.get("state") === "closed") return Response.json([]);
    const first = 7 + (Number(u.searchParams.get("page")) - 1) * 100;
    return Response.json(Array.from({ length: perPage }, (_, i) => ({ number: first + i, title: "t", html_url: `https://github.com/me/big/pull/${first + i}`, created_at: "2026-01-01", labels: [], pull_request: {} })));
  }) as typeof fetch;
  const run = (budget: Budget) => syncUser(t.env, 1, budget, new Budget(40), 10, 0);
  const saved = () => ({ ...(t.db.prepare("SELECT head_sha, merge_state, checks FROM pr_status").get() as object) });
  return { ...t, run, saved, reads: () => reads, requests: () => requests };
}

test("a merge state still unknown in a sync is asked for again at the end of the run", async () => {
  const t = unsettledPr(["unknown", "clean"]);
  const budget = new Budget(45);
  assert.equal((await t.run(budget)).done, true);
  assert.deepEqual(t.saved(), { head_sha: "abc", merge_state: "clean", checks: "pass" });
  assert.equal(t.reads(), 2);
  assert.equal(45 - budget.left, t.requests(), "asking again counts against the budget");
});

test("a sync asks only once more, and not about a PR whose head moved on", async () => {
  const still = unsettledPr(["unknown"]);
  await still.run(new Budget(45));
  assert.deepEqual([still.reads(), still.saved()], [2, { head_sha: "abc", merge_state: "unknown", checks: "pass" }]);
  const moved = unsettledPr(["unknown", "clean"], ["abc", "def"]);
  await moved.run(new Budget(45));
  assert.deepEqual(moved.saved(), { head_sha: "abc", merge_state: "unknown", checks: "pass" });
});

test("a sync that uses up its budget does not ask again, and keeps what it read", async () => {
  const t = unsettledPr(["unknown", "clean"], ["abc"], 100); // every page is full, so the cards take all that is left
  const budget = new Budget(12); // token, repo list and the PR's five; the rest goes to pages of cards
  assert.equal((await t.run(budget)).done, false);
  assert.deepEqual([t.reads(), t.requests(), budget.left], [1, 12, 0]);
  assert.deepEqual(t.saved(), { head_sha: "abc", merge_state: "unknown", checks: "pass" });
});
