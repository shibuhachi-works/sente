import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { generateKeyPairSync } from "node:crypto";
import worker, { merge } from "../src/index.ts";
import { signSession } from "../src/lib/crypto.ts";

const SHA = "a".repeat(40);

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

async function setup({ canMerge = 1, shown = SHA, liveSha = SHA, liveState = "clean", repoSettings = {} as Record<string, boolean>, permissionNow = "write", protectedBranch = false, rules = [] as unknown[], branchStatus = 200, rulesStatus = 200, rulesMessage = "", baseAfter = "main", liveChecks = "success", liveReview = "clean", state = "open", reads = [] as { mergeable_state?: string; head?: { sha: string } }[] } = {}) {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const { db, DB } = fakeD1();
  db.exec("INSERT INTO users (id, login) VALUES (1, 'me')");
  db.exec("INSERT INTO installations (user_id, installation_id, checked_at) VALUES (1, 9, datetime('now'))");
  db.exec(`INSERT INTO repos (user_id, owner, name, installation_id, can_write, can_merge) VALUES (1, 'me', 'big', 9, 1, ${canMerge})`);
  db.exec("INSERT INTO cards (user_id, owner, repo, number, is_pr, title, url, created_at) VALUES (1, 'me', 'big', 7, 1, 'Add list', 'https://github.com/me/big/pull/7', '2026-01-01')");
  db.exec(`INSERT INTO pr_status (user_id, owner, repo, number, head_sha, merge_state, checks, review) VALUES (1, 'me', 'big', 7, '${shown}', 'clean', 'pass', 'ok')`);
  const calls: string[] = [];
  let pullReads = 0;
  const bodies: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    calls.push(`${init?.method || "GET"} ${u.pathname}`);
    if (u.pathname.endsWith("/access_tokens")) return Response.json({ token: "t" });
    if (u.pathname === "/repos/me/big/pulls/7") { pullReads++; return Response.json({ state, head: { sha: liveSha }, base: { ref: pullReads > 1 ? baseAfter : "main" }, mergeable_state: liveState, ...reads[Math.min(pullReads, reads.length) - 1] }); }
    if (u.pathname === "/repos/me/big/branches/main") return branchStatus === 200 ? Response.json({ protected: protectedBranch }) : new Response("no", { status: branchStatus });
    if (u.pathname === "/repos/me/big/rules/branches/main") return rulesStatus === 200 ? Response.json(rules) : Response.json({ message: rulesMessage }, { status: rulesStatus });
    if (u.pathname === `/repos/me/big/commits/${liveSha}/check-runs`) return Response.json({ total_count: 1, check_runs: [{ status: "completed", conclusion: liveChecks }] });
    if (u.pathname === `/repos/me/big/commits/${liveSha}/status`) return Response.json({ state: "pending", total_count: 0 });
    if (u.pathname === "/repos/me/big/pulls/7/reviews") return Response.json([]);
    if (u.pathname === "/repos/me/big/issues/7/comments") {
      const open = liveReview === "findings";
      return Response.json([{ user: { login: "chatgpt-codex-connector[bot]" }, body: `<!-- codex-review-state:v1 ${JSON.stringify({ code_review: { commit_sha: liveSha, status: "completed", has_unresolved_findings: false }, security_review: { commit_sha: liveSha, status: liveReview === "running" ? "running" : "completed", has_unresolved_findings: liveReview === "running" ? null : open } })} -->` }]);
    }
    if (u.pathname === "/repos/me/big/pulls/7/merge") { bodies.push(String(init?.body)); return Response.json({ merged: true }); }
    if (u.pathname === "/repos/me/big") return Response.json(repoSettings);
    if (u.pathname === "/repos/me/big/collaborators/me/permission") return Response.json({ permission: permissionNow });
    if (u.pathname === "/installation/repositories") return Response.json({ repositories: [{ name: "big", owner: { login: "me" } }] });
    if (u.pathname.startsWith("/repos/me/big/issues")) return Response.json([]);
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  const env = { DB, SESSION_SECRET: "s".repeat(32), GITHUB_APP_ID: "1", GITHUB_APP_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString() } as never;
  const cookie = "sente=" + (await signSession("s".repeat(32), { uid: 1, login: "me", exp: Date.now() + 60_000 }));
  const press = (body: unknown, headers: Record<string, string> = { "x-sente": "1" }) => worker.fetch(new Request("https://sente.test/api/merge", {
    method: "POST", headers: { cookie, "content-type": "application/json", ...headers }, body: JSON.stringify(body),
  }), env, { waitUntil() {} } as never);
  // The same press with no waiting between the asks.
  const pressNow = () => merge(new Request("https://sente.test/api/merge", { method: "POST", headers: { "x-sente": "1" }, body: JSON.stringify({ key, sha: SHA }) }), env, { uid: 1, login: "me", exp: Date.now() + 60_000 }, 0);
  const asked = () => calls.filter((c) => c === "GET /repos/me/big/pulls/7").length;
  return { db, env, calls, bodies, press, pressNow, asked, merged: () => calls.includes("PUT /repos/me/big/pulls/7/merge") };
}

const key = "github:me/big#7";

test("pressing Merge merges the PR at the shown commit and takes the card off the list", async () => {
  const t = await setup();
  const r = await t.press({ key, sha: SHA });
  assert.equal(r.status, 200);
  assert.ok(t.merged());
  assert.equal((t.db.prepare("SELECT COUNT(*) AS n FROM cards").get() as { n: number }).n, 0);
  assert.equal((t.db.prepare("SELECT action FROM history").get() as { action: string }).action, "merge");
});

test("no merge when the PR moved on since the page was drawn", async () => {
  const t = await setup({ liveSha: "b".repeat(40) });
  assert.equal((await t.press({ key, sha: SHA })).status, 409);
  assert.equal(t.merged(), false);
});

test("a PR already merged on GitHub, or already off the list, answers 410 so the page takes the card out", async () => {
  const t = await setup({ state: "closed" });
  assert.equal((await t.press({ key, sha: SHA })).status, 410);
  assert.equal(t.merged(), false);
  assert.equal((t.db.prepare("SELECT (SELECT COUNT(*) FROM cards) + (SELECT COUNT(*) FROM pr_status) + (SELECT COUNT(*) FROM history) AS n").get() as { n: number }).n, 0);
  const before = t.calls.length;
  assert.equal((await t.press({ key, sha: SHA })).status, 410);
  assert.equal(t.calls.length, before, "GitHub is not asked about a card that is gone");
});

test("no merge when the button's commit is not the one sente showed", async () => {
  const t = await setup({ shown: "c".repeat(40) });
  assert.equal((await t.press({ key, sha: SHA })).status, 409);
  assert.equal(t.merged(), false);
});

test("no merge when GitHub says it cannot merge cleanly now", async () => {
  const t = await setup({ liveState: "blocked" });
  assert.equal((await t.press({ key, sha: SHA })).status, 409);
  assert.equal(t.merged(), false);
});

test("no merge without write access, or without the page's header", async () => {
  const t = await setup({ canMerge: 0 });
  assert.equal((await t.press({ key, sha: SHA })).status, 403);
  const u = await setup();
  assert.equal((await u.press({ key, sha: SHA }, {})).status, 403);
  assert.equal(t.merged() || u.merged(), false);
});

test("the scheduled sync never merges", async () => {
  const t = await setup();
  await worker.scheduled({} as never, t.env, {} as never);
  assert.ok(t.calls.length > 0);
  assert.equal(t.calls.some((c) => c.startsWith("PUT") && c.endsWith("/merge")), false);
});

test("the merge uses a method the repo allows", async () => {
  const t = await setup({ repoSettings: { allow_merge_commit: false, allow_squash_merge: true } });
  assert.equal((await t.press({ key, sha: SHA })).status, 200);
  assert.deepEqual(JSON.parse(t.bodies[0]), { sha: SHA, merge_method: "squash" });
});

test("a merge leaves a scan's staged copy for the scan to count", async () => {
  const t = await setup();
  t.db.exec("INSERT INTO cards_stage (user_id, owner, repo, number, is_pr, title, url, created_at) VALUES (1, 'me', 'big', 7, 1, 't', 'u', 'x')");
  assert.equal((await t.press({ key, sha: SHA })).status, 200);
  assert.equal((t.db.prepare("SELECT COUNT(*) AS n FROM cards_stage").get() as { n: number }).n, 1);
});

test("no merge when GitHub says the person can no longer write, even with a recent sign-in", async () => {
  for (const p of ["read", "none"]) {
    const t = await setup({ permissionNow: p });
    const r = await t.press({ key, sha: SHA });
    assert.deepEqual([r.status, r.headers.get("x-sente-error")], [403, "no_merge"]);
    assert.equal(t.merged(), false);
  }
});

test("no merge when checks or the review turned bad on the same commit, and the fresh state is saved", async () => {
  for (const opts of [{ liveReview: "findings" }, { liveChecks: "failure" }, { liveReview: "running" }]) {
    const t = await setup(opts);
    const r = await t.press({ key, sha: SHA });
    assert.equal(r.status, 409);
    assert.equal(t.merged(), false);
    const st = t.db.prepare("SELECT checks, review FROM pr_status").get() as { checks: string; review: string };
    assert.ok(st.review === "findings" || st.review === "pending" || st.checks === "fail");
  }
});

test("on a protected branch or one with rulesets, nobody merges from sente, admins included", async () => {
  for (const permissionNow of ["write", "admin"]) {
    for (const opts of [{ protectedBranch: true }, { rules: [{ type: "pull_request" }] }, { branchStatus: 500 }, { rulesStatus: 403, rulesMessage: "Resource not accessible by integration" }]) {
      const t = await setup({ ...opts, permissionNow });
      const r = await t.press({ key, sha: SHA });
      assert.deepEqual([r.status, r.headers.get("x-sente-error")], [403, "guarded"]);
      assert.equal(t.merged(), false);
    }
  }
});

test("a private repo on a free plan, where GitHub has no rulesets, can still be merged", async () => {
  const t = await setup({ rulesStatus: 403, rulesMessage: "Upgrade to GitHub Pro or make this repository public to enable this feature." });
  assert.equal((await t.press({ key, sha: SHA })).status, 200);
  assert.ok(t.merged());
});

test("no merge when the PR's target branch was changed while sente was checking it", async () => {
  const t = await setup({ baseAfter: "release" });
  assert.equal((await t.press({ key, sha: SHA })).status, 409);
  assert.equal(t.merged(), false);
});

test("a merge state GitHub is still working out is asked for again, and the PR merges once it is clean", async () => {
  const t = await setup({ reads: [{ mergeable_state: "unknown" }, { mergeable_state: "unknown" }, { mergeable_state: "clean" }] });
  assert.equal((await t.pressNow()).status, 200);
  assert.ok(t.merged());
  // The other checks still ran, and the PR was read once more right before the merge.
  assert.ok(t.calls.includes("GET /repos/me/big/branches/main") && t.calls.includes(`GET /repos/me/big/commits/${SHA}/check-runs`));
  assert.equal(t.asked(), 4);
});

test("no merge while GitHub keeps working it out, and the reason is not the one for a conflict", async () => {
  const t = await setup({ liveState: "unknown" });
  const r = await t.pressNow();
  assert.deepEqual([r.status, r.headers.get("x-sente-error")], [409, "still_checking"]);
  assert.equal(t.merged(), false);
  assert.equal(t.asked(), 3);
});

test("no merge when the answer after asking again is a conflict", async () => {
  const t = await setup({ reads: [{ mergeable_state: "unknown" }, { mergeable_state: "dirty" }] });
  const r = await t.pressNow();
  assert.deepEqual([r.status, r.headers.get("x-sente-error")], [409, "not_clean"]);
  assert.equal(t.merged(), false);
  assert.equal(t.asked(), 2);
});

test("no merge when the head commit changed while asking again", async () => {
  const t = await setup({ reads: [{ mergeable_state: "unknown" }, { mergeable_state: "clean", head: { sha: "b".repeat(40) } }] });
  const r = await t.pressNow();
  assert.deepEqual([r.status, r.headers.get("x-sente-error")], [409, "changed"]);
  assert.equal(t.merged(), false);
});

test("no merge when checks turned bad while GitHub was working out the merge state", async () => {
  const t = await setup({ liveChecks: "failure", reads: [{ mergeable_state: "unknown" }, { mergeable_state: "clean" }] });
  const r = await t.pressNow();
  assert.deepEqual([r.status, r.headers.get("x-sente-error")], [409, "not_ready"]);
  assert.equal(t.merged(), false);
});
