import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readSession, signSession, verifyWebhook } from "../src/lib/crypto.ts";

test("verifyWebhook accepts GitHub's signature and rejects others", async () => {
  const body = '{"action":"labeled"}';
  const good = "sha256=" + createHmac("sha256", "s3cret").update(body).digest("hex");
  assert.equal(await verifyWebhook("s3cret", body, good), true);
  assert.equal(await verifyWebhook("other", body, good), false);
  assert.equal(await verifyWebhook("s3cret", body + " ", good), false);
  assert.equal(await verifyWebhook("s3cret", body, null), false);
  assert.equal(await verifyWebhook("s3cret", body, "sha1=abc"), false);
  assert.equal(await verifyWebhook("", body, good), false);
});

test("sessions round-trip, expire, and reject tampering", async () => {
  const s = { uid: 1, login: "octo", exp: 2_000 };
  const v = await signSession("k", s);
  assert.deepEqual(await readSession("k", v, 1_000), s);
  assert.equal(await readSession("k", v, 3_000), null); // expired
  assert.equal(await readSession("other", v, 1_000), null);
  const [p, mac] = v.split(".");
  const forged = btoa(JSON.stringify({ ...s, uid: 2 })).replace(/=+$/, "") + "." + mac;
  assert.equal(await readSession("k", forged, 1_000), null);
  assert.equal(await readSession("k", p, 1_000), null);
  assert.equal(await readSession("k", null, 1_000), null);
});
