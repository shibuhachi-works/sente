import { test } from "node:test";
import assert from "node:assert/strict";
import { allowedLogins, isAllowed } from "../src/lib/allow.ts";

test("allowedLogins: unset or blank means anyone", () => {
  assert.equal(allowedLogins(undefined), null);
  assert.equal(allowedLogins(" \n, "), null);
});

test("isAllowed: listed logins only, any case, commas or spaces", () => {
  const raw = "Alice, bob\ncarol";
  assert.ok(isAllowed(raw, "alice"));
  assert.ok(isAllowed(raw, "BOB"));
  assert.ok(isAllowed(raw, "carol"));
  assert.ok(!isAllowed(raw, "mallory"));
  assert.ok(!isAllowed(raw, "ali"));
  assert.ok(isAllowed(undefined, "anyone"));
});
