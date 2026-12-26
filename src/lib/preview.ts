// The page on made-up cards, for trying out a change before it goes live. Used only by a Worker whose PREVIEW
// variable is "1" (the `previews` block in wrangler.jsonc sets it; production does not). A preview address is open to
// anyone, so a preview holds no keys and no real data, never talks to GitHub, and its buttons save nothing.

import type { GhFile } from "./diff.ts";
import { kindOf } from "./cards.ts";
import { refuse } from "./refuse.ts";

export const SAMPLE_LOGIN = "sample_user"; // GitHub logins have no underscore, so this is nobody's account
/** Merging this one is refused, to see what the page does then. */
export const REFUSED = 15;

type Sample = {
  repo: string; number: number; title: string; days: number; labels?: string[]; mine?: boolean;
  pr?: { merge?: string; checks?: string; review?: string; add: number; del: number; files: number } | null; // null: a PR not read yet
};

const SAMPLES: Sample[] = [
  { repo: "shop", number: 12, title: "Fix a typo on the checkout page", days: 1, pr: { add: 2, del: 2, files: 1 } },
  { repo: "shop", number: 14, title: "Let people choose the order of search results", days: 9, labels: ["P1"], pr: { add: 180, del: 42, files: 6 } },
  { repo: "blog", number: REFUSED, title: "Merging this one fails (to see the error)", days: 3, pr: { add: 31, del: 8, files: 2 } },
  { repo: "library", number: 4, title: "A repo you can only read, so there is no Merge button", days: 2, pr: { add: 12, del: 0, files: 1 } },
  { repo: "shop", number: 16, title: "Payments sometimes run twice", days: 2, labels: ["urgent", "P0"], pr: { checks: "fail", add: 64, del: 20, files: 3 } },
  { repo: "blog", number: 17, title: "支払い画面の説明を、はじめての人にも分かるように書き直して、スマホで見たときに折り返しが崩れないようにする", days: 14, pr: { merge: "dirty", add: 420, del: 377, files: 18 } },
  { repo: "shop", number: 18, title: "Add notification settings", days: 5, pr: { review: "findings", add: 90, del: 11, files: 4 } },
  { repo: "blog", number: 19, title: "Load images faster", days: 0, mine: true, pr: { checks: "pending", review: "pending", add: 55, del: 30, files: 3 } },
  { repo: "blog", number: 20, title: "A pull request sente has not read yet", days: 0, pr: null },
  { repo: "shop", number: 30, title: "Decide the price of the yearly plan", days: 21, labels: ["decision-needed", "P2"] },
  { repo: "shop", number: 31, title: "Register the store description", days: 6, labels: ["human-task"], mine: true },
  { repo: "blog", number: 32, title: "Tidy up old images", days: 40 },
  { repo: "blog", number: 33, title: "Dark theme", days: 60, labels: ["cc-hold"] },
  { repo: "old-site", number: 40, title: "Update the copyright year", days: 90 },
  { repo: "old-site", number: 41, title: "Replace the old logo", days: 75, pr: { add: 3, del: 3, files: 1 } },
  { repo: "shop", number: 34, title: "Wait for the bank's reply", days: 12, labels: ["cc-wait"] },
];

/** The made-up user's id: a number worked out from the samples, so branches with different samples can share the
 *  preview database without overwriting each other. */
export const SAMPLE_UID = [...JSON.stringify(SAMPLES)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 2_147_483_647, 7);

/** Put the samples in the preview database if they are missing or a day old. Not on every visit: a preview is
 *  open to anyone, and the account's daily D1 writes are shared with production. */
export async function seedSamples(db: D1Database): Promise<void> {
  const uid = SAMPLE_UID;
  const have = await db.prepare("SELECT 1 AS ok FROM installations WHERE user_id = ? AND checked_at > datetime('now', '-1 day')").bind(uid).first();
  if (have) return;
  const me = JSON.stringify([SAMPLE_LOGIN]);
  await db.batch([
    db.prepare("INSERT OR IGNORE INTO users (id, login) VALUES (?, ?)").bind(uid, SAMPLE_LOGIN),
    ...["shop", "blog", "library", "old-site"].map((r) => db.prepare(
      "INSERT OR REPLACE INTO repos (user_id, owner, name, installation_id, can_write, can_merge) VALUES (?, 'sample', ?, 1, ?, ?)",
    ).bind(uid, r, r === "library" ? 0 : 1, r === "library" ? 0 : 1)),
    ...SAMPLES.flatMap((s) => {
      const isPr = s.pr !== undefined;
      const card = db.prepare(
        "INSERT OR REPLACE INTO cards (user_id, owner, repo, number, is_pr, title, url, labels, kind, created_at, assignees) " +
        "VALUES (?, 'sample', ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', ?), ?)",
      ).bind(uid, s.repo, s.number, isPr ? 1 : 0, s.title,
        // Links go to a real page of sente's own repo, since the made-up repos have none.
        "https://github.com/shibuhachi-works/sente/pull/1",
        JSON.stringify(s.labels ?? []), kindOf(isPr, s.labels ?? []), `-${s.days} days`, s.mine ? me : "[]");
      if (!s.pr) return [card];
      const p = s.pr;
      return [card, db.prepare(
        "INSERT OR REPLACE INTO pr_status (user_id, owner, repo, number, head_sha, merge_state, checks, review, additions, deletions, changed_files) VALUES (?, 'sample', ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).bind(uid, s.repo, s.number, "a".repeat(40), p.merge ?? "clean", p.checks ?? "pass", p.review ?? "ok", p.add, p.del, p.files)];
    }),
    // Last, so the samples count as present only once all of them are in.
    db.prepare("INSERT OR REPLACE INTO installations (user_id, installation_id, checked_at) VALUES (?, 1, datetime('now'))").bind(uid),
  ]);
  // One hidden repo, to see how that looks. On its own, so a preview database without the column still works.
  try { await db.prepare("UPDATE repos SET hidden = 1 WHERE user_id = ? AND name = 'old-site'").bind(uid).run(); } catch { /* before migration 0009 */ }
}

const FILES: GhFile[] = [
  { filename: "src/checkout.ts", status: "modified", additions: 2, deletions: 1, patch: "@@ -1,4 +1,5 @@\n import { pay } from './pay';\n-const label = 'Chekout';\n+const label = 'Checkout';\n+const note = 'You can cancel at any time.';\n export { label };" },
  { filename: "docs/pay.md", previous_filename: "docs/payment.md", status: "renamed", additions: 0, deletions: 0 },
  { filename: "public/logo.png", status: "added", additions: 0, deletions: 0 },
];
export const sampleFiles = (): GhFile[] => FILES;

/** Has a comment, which is taken out, and HTML, which shows as the letters it is made of. */
export const sampleBody = (): string => `<!-- a template note nobody should see -->
## What changes

- The button now says "Checkout" instead of "Chekout"
- A line under it says that you can cancel at any time

## Why

People asked if the misspelled page was the real shop. お客さんから「本物の画面ですか」と聞かれたため。

<b>HTML is shown as it was typed</b>, and so is [a link](https://example.com).`;

/** What a button's request gets back. Nothing is saved: a reload brings every card back. */
export async function sampleAction(req: Request): Promise<Response> {
  if (req.headers.get("x-sente") !== "1") return refuse("bad_request", 403, "forbidden");
  const { key } = (await req.json().catch(() => ({}))) as { key?: unknown };
  const n = typeof key === "string" ? Number(/^github:sample\/[a-z-]+#([0-9]+)$/.exec(key)?.[1]) : NaN;
  if (!SAMPLES.some((s) => s.number === n)) return refuse("gone", 404, "not found");
  if (new URL(req.url).pathname === "/api/merge" && n === REFUSED) return refuse("changed", 409, "this pull request changed; reload the page");
  return Response.json({ ok: true });
}
