import { test } from "node:test";
import assert from "node:assert/strict";
import { trimDiff, PATCH_MAX, DIFF_MAX } from "../src/lib/diff.ts";

const f = (name: string, patch?: string) => ({ filename: name, status: "modified", additions: 1, deletions: 1, ...(patch === undefined ? {} : { patch }) });

test("trimDiff: keeps small patches whole and marks files without one", () => {
  const d = trimDiff([f("a.ts", "@@ -1 +1 @@\n-a\n+b"), f("img.png")], 2);
  assert.equal(d.files[0].patch, "@@ -1 +1 @@\n-a\n+b");
  assert.equal(d.files[0].cut, false);
  assert.equal(d.files[1].patch, null);
  assert.equal(d.more, false);
});

test("trimDiff: cuts a long patch at a line end", () => {
  const long = Array.from({ length: 5000 }, (_, i) => `+line ${i}`).join("\n");
  const d = trimDiff([f("big.ts", long)], 1);
  assert.ok(d.files[0].cut);
  assert.ok(d.files[0].patch!.length <= PATCH_MAX);
  assert.ok(!d.files[0].patch!.endsWith("\n"));
  assert.ok(long.startsWith(d.files[0].patch!));
});

test("trimDiff: stops adding text past the total cap", () => {
  const p = "+" + "x".repeat(PATCH_MAX - 10);
  const many = Array.from({ length: Math.ceil(DIFF_MAX / PATCH_MAX) + 3 }, (_, i) => f(`f${i}`, p));
  const d = trimDiff(many, many.length);
  const total = d.files.reduce((n, x) => n + (x.patch?.length ?? 0), 0);
  assert.ok(total <= DIFF_MAX);
  assert.ok(d.files[d.files.length - 1].cut);
});

test("trimDiff: says when GitHub has more files than were read", () => {
  const d = trimDiff([f("a"), f("b")], 250);
  assert.equal(d.total, 250);
  assert.ok(d.more);
});

test("trimDiff: GitHub's next page marks files left out even when the copied count is old", () => {
  const files = Array.from({ length: 100 }, (_, i) => f(`f${i}`, "+x"));
  const d = trimDiff(files, 80, true);
  assert.ok(d.more);
  assert.equal(d.total, null);
  const e = trimDiff(files, 0, false);
  assert.equal(e.more, false);
  assert.equal(e.total, 100);
});

import { hasNextPage } from "../src/lib/github.ts";
test("hasNextPage: reads rel=next from a Link header", () => {
  assert.ok(hasNextPage('<https://api.github.com/x?page=2>; rel="next", <https://api.github.com/x?page=3>; rel="last"'));
  assert.ok(!hasNextPage('<https://api.github.com/x?page=1>; rel="prev"'));
  assert.ok(!hasNextPage(null));
});
