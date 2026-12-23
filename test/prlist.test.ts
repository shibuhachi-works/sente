import { test } from "node:test";
import assert from "node:assert/strict";
import { facts, groupOf, groupRows, type PrRow } from "../src/lib/prlist.ts";

const row = (o: Partial<PrRow>): PrRow => ({
  host: "github", owner: "o", repo: "r", number: 1, title: "t", url: "https://github.com/o/r/pull/1", labels: "[]", created_at: "2026-01-01",
  can_merge: 1, head_sha: "a".repeat(40), merge_state: "clean", checks: "pass", review: "ok",
  review_comments: 0, additions: 10, deletions: 2, changed_files: 1, ...o,
});

test("groupOf: clean with passing or no checks and no findings is ready", () => {
  assert.equal(groupOf(row({})), "ready");
  assert.equal(groupOf(row({ checks: "none", review: "none" })), "ready");
  assert.equal(groupOf(row({ merge_state: "dirty" })), "fix");
  assert.equal(groupOf(row({ checks: "fail" })), "fix");
  assert.equal(groupOf(row({ review: "findings", review_comments: 2 })), "fix");
  assert.equal(groupOf(row({ checks: "pending" })), "waiting");
  assert.equal(groupOf(row({ review: "unknown" })), "waiting");
  assert.equal(groupOf(row({ review: "pending" })), "waiting");
  assert.equal(groupOf(row({ merge_state: "blocked" })), "waiting");
  assert.equal(groupOf(row({ merge_state: "unknown" })), "waiting");
  assert.equal(groupOf(row({ head_sha: null, merge_state: null, checks: null, review: null })), "waiting");
  assert.equal(groupOf(row({ head_sha: "", merge_state: "unreadable", checks: "none", review: "none" })), "waiting");
});

test("groupRows: ready goes smallest change first, then oldest; the rest oldest first", () => {
  const g = groupRows([
    row({ number: 1, additions: 300, created_at: "2026-01-01" }),
    row({ number: 2, additions: 5, created_at: "2026-01-03" }),
    row({ number: 3, additions: 5, created_at: "2026-01-02" }),
    row({ number: 4, checks: "fail", created_at: "2026-01-05" }),
    row({ number: 5, checks: "fail", created_at: "2026-01-04" }),
  ]);
  assert.deepEqual(g.ready.map((r) => r.number), [3, 2, 1]);
  assert.deepEqual(g.fix.map((r) => r.number), [5, 4]);
  assert.deepEqual(g.waiting, []);
});

test("facts: review, tests, conflict and size in plain words", () => {
  assert.deepEqual(facts(row({ merge_state: "dirty", checks: "fail", review: "findings", review_comments: 3, additions: 12, deletions: 3, changed_files: 2 })),
    ["review: findings", "tests ✗", "conflict", "2 files · +12 −3"]);
  assert.deepEqual(facts(row({ head_sha: null })), ["state not read yet"]);
  assert.deepEqual(facts(row({ head_sha: "", merge_state: "unreadable" })), ["state could not be read"]);
});
