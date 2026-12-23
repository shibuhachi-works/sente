import { test } from "node:test";
import assert from "node:assert/strict";
import { kindOf, safeUrl, toCard } from "../src/lib/cards.ts";

test("kindOf sorts by labels, PRs by merge-ready", () => {
  assert.equal(kindOf(false, ["decision-needed"]), "decision");
  assert.equal(kindOf(true, ["human-task"]), "human");
  assert.equal(kindOf(true, ["merge-ready"]), "merge");
  assert.equal(kindOf(true, []), "review");
  assert.equal(kindOf(false, ["bug"]), "issue");
});

test("toCard keeps the title and labels, not the body", () => {
  const c = toCard({ owner: "o", name: "r" }, {
    number: 3, title: "t", html_url: "https://github.com/o/r/pull/3", created_at: "2026-12-21T00:00:00Z",
    labels: [{ name: "merge-ready" }, "x"], pull_request: {}, body: "secret", assignees: [{ login: "Me" }, {}] } as never);
  assert.deepEqual(c, { host: "github", owner: "o", repo: "r", number: 3, is_pr: true, title: "t", url: "https://github.com/o/r/pull/3", labels: ["merge-ready", "x"], kind: "merge", created_at: "2026-12-21T00:00:00Z", assignees: ["me"] });
  assert.equal("body" in c, false);
});

test("safeUrl keeps only issue and PR links on the card's own host", () => {
  assert.equal(safeUrl("github", "https://github.com/o/r/issues/1"), "https://github.com/o/r/issues/1");
  assert.equal(safeUrl("github", "javascript:alert(1)"), "");
  assert.equal(safeUrl("github", "https://evil.example/o/r/issues/1"), "");
  // A host sente does not know allows no links at all, even a GitHub one.
  assert.equal(safeUrl("gitlab", "https://github.com/o/r/issues/1"), "");
  assert.equal(safeUrl("__proto__", "https://github.com/o/r/issues/1"), "");
});
