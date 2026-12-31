import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../src/index.ts";
import { DICT, type Dict, type ErrorCode, LANGS, pickLang } from "../src/lib/i18n.ts";
import { deletedPage, deletePage, errorPage, homeBody, landing, layout, signInAgain } from "../src/lib/page.ts";
import { groupRows, type PrRow } from "../src/lib/prlist.ts";

/** Every string of a dictionary with its path; functions are called with numbers. */
function words(d: unknown, path = ""): [string, string][] {
  if (typeof d === "string") return [[path, d]];
  if (typeof d === "function") return [[path, String((d as (...a: unknown[]) => unknown)(2, 3, 4))]];
  return Object.entries(d as object).flatMap(([k, v]) => words(v, path ? `${path}.${k}` : k));
}

test("every language has the same words, none of them empty", () => {
  const keys = words(DICT.en).map(([k]) => k).sort();
  for (const l of LANGS) {
    assert.deepEqual(words(DICT[l]).map(([k]) => k).sort(), keys, l);
    for (const [k, w] of words(DICT[l])) assert.ok(w.trim(), `${l}: ${k}`);
  }
});

test("a language keeps the marks the script fills in", () => {
  const marks = (d: Dict) => words(d).map(([k, w]) => [k, [...new Set(w.match(/[\u0001-\u0003]/g))].sort().join()]).filter(([, m]) => m).sort();
  for (const l of LANGS) assert.deepEqual(marks(DICT[l]), marks(DICT.en), l);
});

/** The same dictionary with every string put in brackets, so words that do not come from it stand out. */
const mark = (d: unknown): unknown => typeof d === "string" ? `⟦${d}⟧` : typeof d === "function" ? (...a: unknown[]) => `⟦${String(d(...a))}⟧`
  : Object.fromEntries(Object.entries(d as object).map(([k, v]) => [k, mark(v)]));

test("no words on a page are written outside the dictionaries", () => {
  const real = DICT.ja;
  try {
    (DICT as { ja: unknown }).ja = mark(DICT.en);
    // Data on the cards is digits only, so any letters found belong to the page itself.
    const pr = (number: number, o: Partial<PrRow> = {}): PrRow => ({ host: "github", owner: "0", repo: "1", number, title: "2", url: "https://github.com/0/1/pull/2", labels: "[]", created_at: "2026-01-01", can_merge: 1,
      head_sha: "0", merge_state: "clean", checks: "pass", review: "ok", review_comments: 0, additions: 1, deletions: 1, changed_files: 1, assignees: '["3"]', ...o });
    const card = { host: "github", owner: "0", repo: "9", number: 5, is_pr: 0, title: "2", url: "https://github.com/0/9/issues/5", labels: '["7"]', kind: "issue", can_close: 1, created_at: "2026-01-01" };
    const home = homeBody("ja", { login: "3", uid: 0, urgent: ["7"], week: 1, rev: 1, hidden: ["0/8"], cards: [card, ...["decision", "human"].map((kind, i) => ({ ...card, number: 6 + i, kind }))],
      groups: groupRows([pr(1), pr(2, { checks: "fail", merge_state: "dirty" }), pr(3, { checks: "pending", review: "pending" }), pr(4, { merge_state: "behind", review: "findings" }), pr(5, { merge_state: "blocked", checks: "none", review: "none" }), pr(6, { head_sha: null })]) });
    const empty = homeBody("ja", { login: "3", uid: 0, cards: [], groups: groupRows([]) });
    const starts = (["install", "repos", "loading"] as const).map((start) => homeBody("ja", { login: "3", uid: 0, cards: [], groups: groupRows([]), start, installUrl: "https://github.com/apps/0/installations/new" }));
    for (const page of [home, empty, ...starts, landing("ja"), signInAgain("ja"), deletePage("ja", "3", "0"), deletedPage("ja"), errorPage("ja", "expired"), layout("ja", "", "https://example.com")]) {
      const seen = page.replace(/<(script|style)\b[\s\S]*?<\/\1>/g, "");
      const attrs = [...seen.matchAll(/\s(?:aria-label|placeholder|title|alt)="([^"]*)"/g)].map((m) => m[1]);
      const left = [...seen.replace(/<title>sente<\/title>|<h1>sente<\/h1>|\(AGPL-3\.0\)/g, "").split(/<[^>]*>/), ...attrs].join("\n").replace(/⟦[^⟧]*⟧/g, "");
      // The menu names each language in that language.
      const names = LANGS.map((l) => DICT[l].langName);
      assert.deepEqual(left.split("\n").map((x) => x.trim()).filter((x) => /\p{L}/u.test(x) && !names.includes(x)), []);
    }
  } finally {
    (DICT as { ja: unknown }).ja = real;
  }
});

test("every refusal the page can meet names a reason", () => {
  // Plain refusals are left only where no page is waiting: GitHub's webhook and unknown addresses.
  for (const f of ["src/index.ts", "src/ai.ts", "src/lib/preview.ts"]) {
    const plain = [...readFileSync(f, "utf8").matchAll(/new Response\("([^"]+)", \{ status: [45]\d\d/g)].map((m) => m[1]);
    assert.deepEqual(plain.filter((x) => x !== "bad signature" && x !== "not found"), [], f);
  }
});

test("the browser's languages: the most wanted one sente has, by its full tag or a shorter one", () => {
  assert.equal(pickLang(null, "en;q=0.5, ja;q=0.9"), "ja");
  assert.equal(pickLang(null, "fr-FR, ja-JP;q=0.8, en;q=0.7"), "ja");
  assert.equal(pickLang(null, "ja;q=0, fr"), "en");
  assert.equal(pickLang("ja", "en"), "ja");
  assert.equal(pickLang(null, null), "en");
});

test("sign-in that stops part-way shows a page in the person's language, saves nothing and clears its cookies", async () => {
  const DB = { prepare: () => { throw new Error("the database was used"); } };
  const go = (q: string, state = "s1") => worker.fetch(new Request(`https://s.example/auth/callback?${q}`, { headers: { cookie: `sente_state=${state}; sente_next=x`, "accept-language": "ja" } }) as never,
    { SESSION_SECRET: "s", GITHUB_CLIENT_ID: "i", GITHUB_CLIENT_SECRET: "c", ALLOWED_LOGINS: "someone", DB } as never, { waitUntil() {} } as never);
  const github = (answer: () => Response) => { globalThis.fetch = (async () => answer()) as typeof fetch; };
  const check = async (r: Response, status: number, code: ErrorCode) => {
    const page = await r.text();
    assert.equal(r.status, status);
    assert.ok(page.includes(DICT.ja.errors[code]), code);
    assert.match(page, /href="\/auth\/login"/);
    assert.equal(r.headers.getSetCookie().filter((c) => /^sente_(state|next)=;.*Max-Age=0/.test(c)).length, 2);
    return page;
  };
  github(() => { throw new Error("GitHub was asked"); });
  await check(await go("code=c&state=other"), 400, "bad_state");
  const page = await check(await go("error=access_denied&error_description=evil+words&state=s1"), 400, "sign_in_stopped");
  assert.ok(!page.includes("evil"));
  await check(await go("state=s1"), 400, "sign_in_failed");
  await check(await go("code=c&state=s1"), 502, "sign_in_failed");
  github(() => Response.json({ error: "bad_verification_code" }));
  await check(await go("code=c&state=s1"), 502, "sign_in_failed");
  github(() => Response.json({ access_token: "t", id: 5, login: "stranger", installations: [] }));
  await check(await go("code=c&state=s1"), 403, "not_allowed");
});
