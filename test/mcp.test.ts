import { test } from "node:test";
import assert from "node:assert/strict";
import { allCards } from "../src/lib/mcp.ts";
import type { PrRow } from "../src/lib/prlist.ts";

const pr = (number: number, lines: number, created: string): PrRow => ({
  host: "github", owner: "me", repo: "app", number, title: `PR ${number}`, url: `https://github.com/me/app/pull/${number}`, labels: "[]", created_at: created,
  can_merge: 1, head_sha: "a", merge_state: "clean", checks: "pass", review: "ok", review_comments: 0, additions: lines, deletions: 0, changed_files: 1,
});

test("equal points keep the page's order: the smaller ready PR first, as the page shows it", () => {
  const now = Date.parse("2026-12-25");
  // Both open long enough to reach the age cap, so both score the same; the older one is the larger.
  const out = allCards([pr(1, 1000, "2026-01-01"), pr(2, 100, "2026-02-01")], [], "me", [], now);
  assert.equal(out[0].points, out[1].points);
  assert.deepEqual(out.map((c) => c.number), [2, 1]);
});
