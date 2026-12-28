import { LABELS } from "../src/lib/labels.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { DICT, pickLang } from "../src/lib/i18n.ts";
import { facts, groupRows, modeOf, type PrRow } from "../src/lib/prlist.ts";
import { APP_JS, homeBody, landing, layout } from "../src/lib/page.ts";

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
  const out = homeBody("en", { login: "me", uid: 1, groups, cards: [] });
  assert.equal((out.match(/data-m="merge"/g) || []).length, 1);
  assert.ok(out.includes("&lt;b&gt;ready&lt;/b&gt;"));
  assert.ok(!out.includes("<b>ready</b>"));
  assert.ok(out.includes("Needs fixes"));
});

test("homeBody: the strings block cannot close the script tag", () => {
  const out = homeBody("en", { login: "</script><x>", uid: 1, groups: groupRows([]), cards: [] });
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
  const out = homeBody("en", { login: "me", uid: 1, groups: groupRows([row({})]), cards: [] });
  assert.ok(out.includes('<b id="readyn">1</b>'));
});

test("homeBody: account menu holds the picture, name, other language and sign-out", () => {
  const out = homeBody("ja", { login: "me", uid: 42, groups: groupRows([]), cards: [] });
  assert.ok(out.includes('<details class="acct">'));
  assert.ok(out.includes("https://avatars.githubusercontent.com/u/42?s=80"));
  assert.ok(out.includes('href="/lang?to=en"'));
  assert.ok(out.includes('aria-current="true">日本語') || out.includes('aria-current="true"'));
  assert.ok(out.includes('href="/auth/logout"'));
  assert.ok(!out.includes("me · "), "the name is in the menu, not the summary line");
});

test("homeBody: links that leave sente open in a new tab", () => {
  const out = homeBody("en", { login: "me", uid: 1, groups: groupRows([row({})]), cards: [] });
  const ext = out.match(/<a [^>]*href="https:[^"]*"[^>]*>/g) || [];
  assert.ok(ext.length >= 2);
  for (const a of ext) assert.ok(a.includes('target="_blank"') && a.includes('rel="noopener noreferrer"'), a);
});

test("homeBody: each PR has a changes button and a hidden box for the diff", () => {
  const out = homeBody("en", { login: "me", uid: 1, groups: groupRows([row({})]), cards: [] });
  assert.ok(out.includes('data-diff aria-expanded="false"'));
  assert.ok(out.includes('<div class="diff" hidden></div>'));
});

test("homeBody: filter bar with kind chips, search, PR/issue and repo choices", () => {
  const out = homeBody("ja", { login: "me", uid: 1, groups: groupRows([row({})]), cards: [] });
  assert.ok(out.includes('role="search"'));
  assert.ok(out.includes('data-ff="" aria-pressed="true"'));
  assert.ok(out.includes('id="fq"') && out.includes('id="fpr"') && out.includes('id="frepo"'));
  assert.ok(/<li data-k="[^"]+" data-f="(ready|fix|waiting)" data-m="todo" data-w="(judge|work)" data-pr="1" data-repo="[^"]+" data-u="0" data-y="0" data-p="\d+" data-s="[^"]+" data-v="[0-9a-z]+">/.test(out));
});

test("homeBody: search text is escaped and lower-cased", () => {
  const out = homeBody("en", { login: "me", uid: 1, groups: groupRows([row({ title: 'Fix "<b>" BUG' })]), cards: [] });
  assert.ok(out.includes('data-s="'));
  assert.ok(!out.includes('<b>" bug'));
  assert.ok(out.includes("&lt;b&gt;"));
});

test("homeBody: no filter bar when there are no cards", () => {
  const out = homeBody("en", { login: "me", uid: 1, groups: groupRows([]), cards: [] });
  assert.ok(!out.includes('role="search"'));
});

test("homeBody: held and waiting cards are drawn with their sorting, and the ready badge counts only unsorted", () => {
  const groups = groupRows([row({ number: 1 }), row({ number: 2, labels: JSON.stringify([LABELS.hold]) })]);
  const out = homeBody("ja", { login: "me", uid: 1, groups, cards: [] });
  assert.ok(out.includes('data-m="hold"'));
  assert.ok(out.includes('data-seg="todo" aria-pressed="true"'));
  assert.ok(out.includes('data-seg="hold" aria-pressed="false">保留 <span>1</span>'));
  assert.ok(out.includes('<b id="readyn">1</b>'));
  assert.ok(out.includes('data-m="todo">未処理に戻す'));
});

test("homeBody: issue cards get Done and Won't do only where the person may write", () => {
  const card = { host: "github", owner: "o", repo: "r", number: 5, is_pr: 0, title: "t", url: "https://github.com/o/r/issues/5", labels: "[]", kind: "issue" };
  const yes = homeBody("ja", { login: "me", uid: 1, groups: groupRows([]), cards: [{ ...card, can_close: 1 }] });
  assert.ok(yes.includes('data-m="close" data-r="completed"'));
  assert.ok(yes.includes('data-m="close" data-r="not_planned"'));
  const no = homeBody("ja", { login: "me", uid: 1, groups: groupRows([]), cards: [{ ...card, can_close: 0 }] });
  assert.ok(!no.includes('data-m="close"'));
});

test("homeBody: urgent cards first, then the person's own, with tags and chips", () => {
  const groups = groupRows([
    row({ number: 1 }),
    row({ number: 2, assignees: '["me"]' }),
    row({ number: 3, labels: '["P0"]' }),
    row({ number: 4, reviewers: '["ME"]' }),
  ]);
  const out = homeBody("ja", { login: "Me", uid: 1, groups, cards: [], urgent: ["p0"] });
  const order = [...out.matchAll(/data-k="github:o\/r#(\d+)"/g)].map((m) => m[1]);
  assert.deepEqual(order, ["3", "2", "4", "1"]);
  assert.ok(out.includes('data-ff="urgent"') && out.includes('data-ff="mine"'));
  assert.ok(out.includes('<span class="tag tu">急ぎ</span>'));
  assert.ok(out.includes('<span class="tag ty">あなたの番</span>'));
});

test("homeBody: a box for urgent cards above the tabs, only when there are some", () => {
  const card = { host: "github", owner: "o", repo: "r", number: 5, is_pr: 0, title: "t", url: "https://github.com/o/r/issues/5", labels: '["urgent"]', kind: "issue" };
  const page = (labels: string) => homeBody("ja", { login: "me", uid: 1, groups: groupRows([]), cards: [{ ...card, labels }], urgent: ["urgent"] });
  const out = page('["urgent"]');
  assert.ok(out.indexOf('id="urg"') > 0 && out.indexOf('id="urg"') < out.indexOf('class="pages"'));
  assert.ok(!page("[]").includes('id="urg"'));
});

test("homeBody: no urgent chip when no urgent labels are set", () => {
  const out = homeBody("en", { login: "me", uid: 1, groups: groupRows([row({ labels: '["P0"]' })]), cards: [] });
  assert.ok(!out.includes('data-ff="urgent"'));
});

test("homeBody: the repository filter keeps owners apart", () => {
  const out = homeBody("en", { login: "me", uid: 1, groups: groupRows([row({ owner: "alice", repo: "app" }), row({ owner: "bob", repo: "app", number: 2 })]), cards: [] });
  assert.ok(out.includes('<option value="alice/app">alice/app</option>'));
  assert.ok(out.includes('<option value="bob/app">bob/app</option>'));
  assert.ok(out.includes('data-repo="alice/app"') && out.includes('data-repo="bob/app"'));
});

test("modeOf: decisions and PRs ready to merge are for deciding, the rest is work", () => {
  assert.equal(modeOf(false, ["decision-needed"]), "judge");
  assert.equal(modeOf(true, ["decision-needed"], "fix"), "judge");
  assert.equal(modeOf(true, [], "ready"), "judge");
  assert.equal(modeOf(true, ["merge-ready"], "waiting"), "judge");
  assert.equal(modeOf(true, ["merge-ready"], "fix"), "work");
  assert.equal(modeOf(true, [], "waiting"), "work");
  assert.equal(modeOf(true, [], "fix"), "work");
  assert.equal(modeOf(false, ["human-task"]), "work");
  assert.equal(modeOf(false, []), "work");
});

test("homeBody: two tabs split the cards, counting only the ones not sorted yet", () => {
  const card = { host: "github", owner: "o", repo: "r", number: 5, is_pr: 0, title: "t", url: "https://github.com/o/r/issues/5", labels: "[]", kind: "issue" };
  const groups = groupRows([row({ number: 1 }), row({ number: 2, checks: "fail" }), row({ number: 3, labels: JSON.stringify([LABELS.hold]) })]);
  const out = homeBody("ja", { login: "me", uid: 1, groups, cards: [card] });
  assert.ok(out.includes('data-mode="judge" aria-pressed="true">確認・判断 <span>1</span>'));
  assert.ok(out.includes('data-mode="work" aria-pressed="false">作業 <span>2</span>'));
  assert.ok(!homeBody("ja", { login: "me", uid: 1, groups: groupRows([]), cards: [] }).includes("data-mode="));
});

test("the page's script is valid JavaScript", () => {
  // It is a string in the source, so the type check does not read it.
  assert.doesNotThrow(() => new Function(APP_JS));
});

test("homeBody: every number on the overview is a filter the list knows", () => {
  const out = homeBody("en", { login: "me", uid: 1, groups: groupRows([row({})]), cards: [] });
  const nums = [...out.matchAll(/data-num="(\w+)"/g)].map((m) => m[1]);
  const states = [...(out.match(/<select id="ok"[\s\S]*?<\/select>/)?.[0] ?? "").matchAll(/value="(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(nums, ["ready", "fix", "waiting", "other", "hold", "wait"]);
  assert.deepEqual(states, nums);
  assert.doesNotMatch(homeBody("en", { login: "me", uid: 1, groups: groupRows([]), cards: [], week: 3 }), /id="ovl"/, "no cards, no list");
});
