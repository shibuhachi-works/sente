import { test } from "node:test";
import assert from "node:assert/strict";
import { labelChanges, markOf } from "../src/lib/labels.ts";

test("markOf reads cc- labels", () => {
  assert.equal(markOf([]), "todo");
  assert.equal(markOf(["bug", "cc-hold"]), "hold");
  assert.equal(markOf(["cc-wait"]), "wait");
  assert.equal(markOf(["on-hold"]), "todo"); // on-hold is not ours
});

test("labelChanges moves between marks without touching other labels", () => {
  assert.deepEqual(labelChanges(["bug"], "hold"), { add: ["cc-hold"], remove: [] });
  assert.deepEqual(labelChanges(["cc-hold", "bug"], "wait"), { add: ["cc-wait"], remove: ["cc-hold"] });
  assert.deepEqual(labelChanges(["cc-wait"], "todo"), { add: [], remove: ["cc-wait"] });
  assert.deepEqual(labelChanges(["cc-hold"], "hold"), { add: [], remove: [] });
});
