import { test } from "node:test";
import assert from "node:assert/strict";
import { DICT } from "../src/lib/i18n.ts";
import { homeBody } from "../src/lib/page.ts";
import { groupRows } from "../src/lib/prlist.ts";
import { reasons, scoreOf, type ScoreInput } from "../src/lib/score.ts";

const now = Date.parse("2026-02-01T00:00:00Z");
const pts = (o: Partial<ScoreInput>) => scoreOf({ isPr: false, labels: [], urgent: false, mine: false, createdAt: "2026-02-01T00:00:00Z", now, ...o }).points;

test("scoreOf: urgent beats everything else put together", () => {
  assert.ok(pts({ urgent: true }) > pts({ mine: true, labels: ["P0", "decision-needed"], createdAt: "2020-01-01T00:00:00Z" }));
});

test("scoreOf: decisions, then ready PRs, human tasks, PRs to fix, PRs waiting, other issues", () => {
  const order = [pts({ labels: ["decision-needed"] }), pts({ isPr: true, group: "ready" }), pts({ labels: ["human-task"] }), pts({ isPr: true, group: "fix" }), pts({ isPr: true, group: "waiting" }), pts({})];
  assert.deepEqual(order, [...order].sort((a, b) => b - a));
  assert.equal(new Set(order).size, order.length);
});

test("scoreOf: priority labels in any case; waiting adds up to a limit; a bad date adds nothing", () => {
  assert.ok(pts({ labels: ["p1"] }) > pts({ labels: ["P2"] }));
  assert.equal(pts({ createdAt: "2026-01-22T00:00:00Z" }), 30);
  assert.equal(pts({ createdAt: "2020-01-01T00:00:00Z" }), 120);
  assert.equal(pts({ createdAt: "nope" }), 0);
  assert.equal(pts({ createdAt: "2027-01-01T00:00:00Z" }), 0);
});

test("reasons: priority, days from a week on, and a small ready PR", () => {
  const s = scoreOf({ isPr: true, labels: ["P1"], group: "ready", urgent: false, mine: false, lines: 12, createdAt: "2026-01-20T00:00:00Z", now });
  assert.deepEqual(reasons(s, DICT.ja), ["P1", "12日待ち", "小さい変更"]);
  assert.deepEqual(reasons(scoreOf({ isPr: false, labels: [], urgent: false, mine: false, createdAt: "2026-01-30T00:00:00Z", now }), DICT.ja), []);
});

test("homeBody: cards carry their points and reasons, and the view can be switched", () => {
  const card = { host: "github", owner: "o", repo: "r", number: 5, is_pr: 0, title: "t", url: "https://github.com/o/r/issues/5", labels: '["P2"]', kind: "issue", created_at: "2026-01-22T00:00:00Z" };
  const out = homeBody("ja", { login: "me", uid: 1, groups: groupRows([]), cards: [card], now });
  assert.ok(out.includes('data-p="130"'));
  assert.ok(out.includes('<span class="why"><span>P2</span><span>10日待ち</span></span>'));
  assert.ok(out.includes('data-view="one" aria-pressed="true"') && out.includes('id="later"'));
});
