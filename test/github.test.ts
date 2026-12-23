import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, createVerify } from "node:crypto";
import { appJwt, canWrite, pemToDer } from "../src/lib/github.ts";

test("appJwt is an RS256 JWT for the App, valid under 10 minutes", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const jwt = await appJwt("123", pem, 1_000_000);
  const [h, b, sig] = jwt.split(".");
  const dec = (s: string) => JSON.parse(Buffer.from(s, "base64url").toString());
  assert.deepEqual(dec(h), { alg: "RS256", typ: "JWT" });
  assert.deepEqual(dec(b), { iat: 999_940, exp: 1_000_540, iss: "123" });
  const v = createVerify("RSA-SHA256").update(`${h}.${b}`);
  assert.equal(v.verify(publicKey, Buffer.from(sig, "base64url")), true);
});

test("pemToDer refuses PKCS#1 keys with a clear message", () => {
  assert.throws(() => pemToDer("-----BEGIN RSA PRIVATE KEY-----\nAAA\n-----END RSA PRIVATE KEY-----"), /PKCS#8/);
});

test("canWrite needs triage or more", () => {
  assert.equal(canWrite({ pull: true } as never), false);
  assert.equal(canWrite(undefined), false);
  assert.equal(canWrite({ triage: true }), true);
  assert.equal(canWrite({ push: true }), true);
  assert.equal(canWrite({ admin: true }), true);
});

import { Budget, BudgetExhausted, openIssues } from "../src/lib/github.ts";

function fakeGitHub(pages: number) {
  let calls = 0;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    calls++;
    const page = Number(new URL(String(input)).searchParams.get("page"));
    const n = page < pages ? 100 : 7;
    const items = Array.from({ length: n }, (_, k) => ({ number: page * 1000 + k, title: "t", html_url: "https://github.com/o/r/issues/1", created_at: "2026-01-01", labels: [] }));
    return new Response(JSON.stringify(items), { status: 200 });
  }) as typeof fetch;
  return () => calls;
}

test("openIssues follows every page (no cap at 500)", async () => {
  const calls = fakeGitHub(8);
  const all = await openIssues("t", { owner: "o", name: "r" }, new Budget(45));
  assert.equal(all.length, 707);
  assert.equal(calls(), 8);
});

test("openIssues refuses to return a partial scan when the budget runs out", async () => {
  fakeGitHub(8);
  const b = new Budget(3);
  await assert.rejects(openIssues("t", { owner: "o", name: "r" }, b), BudgetExhausted);
  assert.equal(b.left, 0);
});

test("checksResult: any failure fails, anything still running is pending, nothing at all is none", async () => {
  const { checksResult } = await import("../src/lib/github.ts");
  const none = { state: "pending", total_count: 0 };
  assert.equal(checksResult([], none), "none");
  assert.equal(checksResult([{ status: "completed", conclusion: "success" }], none), "pass");
  assert.equal(checksResult([{ status: "completed", conclusion: "success" }, { status: "in_progress", conclusion: null }], none), "pending");
  assert.equal(checksResult([{ status: "completed", conclusion: "failure" }, { status: "in_progress", conclusion: null }], none), "fail");
  assert.equal(checksResult([], { state: "success", total_count: 1 }), "pass");
  assert.equal(checksResult([{ status: "completed", conclusion: "success" }], { state: "error", total_count: 1 }), "fail");
  assert.equal(checksResult([{ status: "completed", conclusion: "skipped" }], none), "pass");
});

test("canMerge needs write or more; triage only sorts", async () => {
  const { canMerge, canWrite } = await import("../src/lib/github.ts");
  assert.equal(canMerge({ triage: true }), false);
  assert.equal(canWrite({ triage: true }), true);
  assert.equal(canMerge({ push: true }), true);
  assert.equal(canMerge({ maintain: true }), true);
  assert.equal(canMerge(undefined), false);
});

test("checksResult never passes when some check runs were not read", async () => {
  const { checksResult } = await import("../src/lib/github.ts");
  const none = { state: "pending", total_count: 0 };
  const ok = Array.from({ length: 100 }, () => ({ status: "completed", conclusion: "success" }));
  assert.equal(checksResult(ok, none, 101), "pending");
  assert.equal(checksResult(ok, none, 100), "pass");
});

test("reviewResult trusts only records that name the head commit", async () => {
  const { reviewResult } = await import("../src/lib/github.ts");
  const bot = { login: "chatgpt-codex-connector[bot]" };
  const human = { login: "someone" };
  const state = (code: object, sec?: object) => ({ user: bot, body: `<!-- codex-pull-request-review-summary -->\n<!-- codex-review-state:v1 ${JSON.stringify({ code_review: code, ...(sec ? { security_review: sec } : {}) })} -->` });
  const clean = (sha: string) => ({ commit_sha: sha, status: "completed", has_unresolved_findings: false });
  const receipt = (prefix: string) => ({ user: bot, body: `<!-- codex-review-receipt:v1 -->\n\nCodex Review: Didn't find any major issues. :tada:\n\n**Reviewed commit:** \`${prefix}\`` });
  const H = "abcdef1234567890";
  // Summary: both reviews finished clean on the head.
  assert.deepEqual(reviewResult(H, [], [state(clean(H), clean(H))]), { review: "ok", count: 0 });
  // A clean security review can leave its findings fields null, as Codex does when it found nothing.
  assert.equal(reviewResult(H, [], [state(clean(H), { commit_sha: H, status: "completed", has_any_findings: null, has_unresolved_findings: null })]).review, "ok");
  // The same summary with entities, as GitHub may store it.
  const esc = state(clean(H)); esc.body = esc.body.replace(/\{/g, "&#123;").replace(/\}/g, "&#125;");
  assert.equal(reviewResult(H, [], [esc]).review, "ok");
  // Clean on an older commit counts for nothing, however recent.
  assert.equal(reviewResult(H, [], [state(clean("old"))]).review, "pending");
  // Code clean but security still running on the head, or security clean only on an older commit: not ok.
  assert.equal(reviewResult(H, [], [state(clean(H), { commit_sha: H, status: "running", has_unresolved_findings: null })]).review, "pending");
  assert.equal(reviewResult(H, [], [state(clean(H), clean("old"))]).review, "pending");
  // Open security findings on the head mean findings.
  assert.equal(reviewResult(H, [], [state(clean(H), { commit_sha: H, status: "completed", has_unresolved_findings: true })]).review, "findings");
  // No summary: a receipt names only a short prefix, which a new commit could share, so it is never ok.
  assert.equal(reviewResult(H, [], [receipt("abcdef1234")]).review, "pending");
  assert.equal(reviewResult(H, [], [receipt("0123456789")]).review, "pending");
  // A summary, when there is one, outweighs receipts.
  assert.equal(reviewResult(H, [], [receipt("abcdef1234"), state(clean("old"))]).review, "pending");
  // A bot review on the head means findings; one on an older commit does not.
  assert.deepEqual(reviewResult(H, [{ user: bot, commit_id: H }], []), { review: "findings", count: 1 });
  assert.deepEqual(reviewResult(H, [{ user: bot, commit_id: "old" }], []), { review: "pending", count: 0 });
  // No sign of the bot at all: none.
  assert.deepEqual(reviewResult(H, [], []), { review: "none", count: 0 });
  // Anyone else's review or comment, even one copying the bot's words, is not the bot's.
  assert.equal(reviewResult(H, [{ user: human, commit_id: H }], [{ ...state(clean(H)), user: human }, { ...receipt("abcdef1234"), user: human }]).review, "none");
});

test("mergeMethodOf picks the first method the repo allows", async () => {
  const { mergeMethodOf } = await import("../src/lib/github.ts");
  assert.equal(mergeMethodOf({}), "merge");
  assert.equal(mergeMethodOf({ allow_merge_commit: false }), "squash");
  assert.equal(mergeMethodOf({ allow_merge_commit: false, allow_squash_merge: false }), "rebase");
  assert.equal(mergeMethodOf({ allow_merge_commit: false, allow_squash_merge: false, allow_rebase_merge: false }), null);
});
