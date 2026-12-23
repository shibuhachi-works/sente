import { test } from "node:test";
import assert from "node:assert/strict";
import { DICT, pickLang } from "../src/lib/i18n.ts";
import { facts, groupRows, type PrRow } from "../src/lib/prlist.ts";
import { homeBody, landing, layout } from "../src/lib/page.ts";

const row = (o: Partial<PrRow>): PrRow => ({
  host: "github", owner: "o", repo: "r", number: 1, title: "t", url: "https://github.com/o/r/pull/1", labels: "[]", created_at: "2026-01-01",
  can_merge: 1, head_sha: "a".repeat(40), merge_state: "clean", checks: "pass", review: "ok",
  review_comments: 0, additions: 10, deletions: 2, changed_files: 1, ...o,
});

test("pickLang: saved choice, then the browser's first supported language, then English", () => {
  assert.equal(pickLang("ja", "en-US"), "ja");
  assert.equal(pickLang(null, "fr-FR,ja;q=0.8,en;q=0.5"), "ja");
  assert.equal(pickLang("xx", "de"), "en");
  assert.equal(pickLang(null, null), "en");
});

test("every language has every word", () => {
  const keys = Object.keys(DICT.en).sort();
  for (const d of Object.values(DICT)) assert.deepEqual(Object.keys(d).sort(), keys);
});

test("facts speak the page's language", () => {
  assert.deepEqual(facts(row({ checks: "fail" }), DICT.ja), ["レビュー ✓", "テスト ✗", "1 ファイル · +10 −2"]);
});

test("homeBody: merge only on ready PRs this person may merge; text is escaped", () => {
  const groups = groupRows([
    row({ number: 1, title: "<b>ready</b>" }),
    row({ number: 2, can_merge: 0 }),
    row({ number: 3, checks: "fail" }),
  ]);
  const out = homeBody("en", { login: "me", groups, cards: [] });
  assert.equal((out.match(/data-m="merge"/g) || []).length, 1);
  assert.ok(out.includes("&lt;b&gt;ready&lt;/b&gt;"));
  assert.ok(!out.includes("<b>ready</b>"));
  assert.ok(out.includes("Needs fixes"));
});

test("homeBody: the strings block cannot close the script tag", () => {
  const out = homeBody("en", { login: "</script><x>", groups: groupRows([]), cards: [] });
  const block = out.slice(out.indexOf('id="strings">'), out.indexOf("</script>", out.indexOf('id="strings">')));
  assert.ok(!block.includes("<"));
});

test("layout and landing: language on the page and a switch to the other one", () => {
  const page = layout("ja", landing("ja"), "https://github.com/o/r");
  assert.ok(page.startsWith('<!doctype html><html lang="ja">'));
  assert.ok(page.includes("GitHub でサインイン"));
  assert.ok(page.includes('href="/lang?to=en"'));
});

test("homeBody: the header badge can be updated by the script", () => {
  const out = homeBody("en", { login: "me", groups: groupRows([row({})]), cards: [] });
  assert.ok(out.includes('<b id="readyn">1</b>'));
});
