import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";
import { homeBody } from "../src/lib/page.ts";
import { groupRows } from "../src/lib/prlist.ts";

const get = (path: string, cookie = "") => worker.fetch(new Request("https://s.example" + path, { headers: { cookie } }) as never, { SESSION_SECRET: "s" } as never, {} as never);

test("the chosen colours are saved in a cookie and drawn from it; anything else means the device's own", async () => {
  const r = await get("/theme?to=dark");
  assert.equal(r.status, 302);
  assert.equal(r.headers.get("location"), "/");
  assert.match(r.headers.get("set-cookie")!, /^sente_theme=dark; Path=\/; HttpOnly; Secure; SameSite=Lax/);
  assert.equal((await get("/theme?to=%22%3E")).headers.get("set-cookie"), null);
  for (const [c, want] of [["sente_theme=dark", ' data-theme="dark"'], ["sente_theme=light", ' data-theme="light"'], ["", ""], ["sente_theme=auto", ""], ['sente_theme="><x', ""]]) {
    assert.ok((await (await get("/", c)).text()).includes(`<html lang="en"${want}>`), c);
  }
});

test("the menu offers the three choices and marks the current one", () => {
  const out = homeBody("ja", { login: "me", uid: 1, groups: groupRows([]), cards: [], theme: "dark" });
  assert.equal(out.match(/data-theme-to=/g)?.length, 3);
  assert.match(out, /data-theme-to="dark" aria-current="true"><svg [^>]*aria-hidden="true">.*?<\/svg>ダーク<\/a>/);
  assert.ok(!out.includes('data-theme-to="light" aria-current'));
});
