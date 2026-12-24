// The PR list: which group a PR is in, and the order within it. Pure functions, so they can be tested alone.

import { kindOf } from "./cards.ts";
import { DICT, type Dict } from "./i18n.ts";
import { MODE_LABELS } from "./labels.ts";

export type PrRow = {
  host: string; owner: string; repo: string; number: number; title: string; url: string; labels: string; created_at: string;
  can_merge: number;
  // From pr_status; null until sync has read the PR's state once.
  head_sha: string | null; merge_state: string | null; checks: string | null; review: string | null;
  review_comments: number | null; additions: number | null; deletions: number | null; changed_files: number | null;
  assignees?: string | null; reviewers?: string | null; // JSON lists of lower-cased logins
};

export type Group = "ready" | "fix" | "waiting";

/** ready: GitHub says it can merge cleanly, checks passed (or there are none) and the review bot has no findings.
 *  fix: a conflict, failing checks or review findings. waiting: anything else (checks running, no state yet, ...). */
export function groupOf(r: PrRow): Group {
  if (!r.head_sha) return "waiting";
  if (r.merge_state === "dirty" || r.checks === "fail" || r.review === "findings") return "fix";
  if (r.merge_state === "clean" && (r.checks === "pass" || r.checks === "none") && (r.review === "ok" || r.review === "none")) return "ready";
  return "waiting";
}

/** judge: only needs looking at and deciding. work: needs hands on it. */
export type Mode = "judge" | "work";

/** Which tab a card goes in, from its labels and, for a PR, its group. A person's own choice (cc-judge, cc-work)
 *  comes first. Otherwise a decision is always a judge card. A PR is
 *  one too when it can be merged now, or is labelled merge-ready and nothing on it needs fixing. The rest is work:
 *  PRs to fix or still to review, human tasks and other issues. */
export function modeOf(isPr: boolean, labels: readonly string[], group?: Group): Mode {
  if (labels.includes(MODE_LABELS.work)) return "work";
  if (labels.includes(MODE_LABELS.judge)) return "judge";
  const kind = kindOf(isPr, labels);
  if (kind === "decision") return "judge";
  if (isPr && (group === "ready" || (group !== "fix" && kind === "merge"))) return "judge";
  return "work";
}

/** A rough time for working through a change of this many lines, in minutes. Only a rule of thumb, to tell a short
 *  job from a long one; null when the size is not known (issues, and PRs not read yet). */
export function estimate(r: { head_sha: string | null; additions: number | null; deletions: number | null }): number | null {
  if (!r.head_sha) return null;
  const lines = (r.additions ?? 0) + (r.deletions ?? 0);
  return lines <= 30 ? 10 : lines <= 100 ? 20 : lines <= 300 ? 45 : lines <= 800 ? 90 : 180;
}

/** Groups in display order. Ready PRs go smallest change first (quick to check, less likely to conflict with
 *  the rest), then oldest; the other groups go oldest first. */
export function groupRows(rows: PrRow[]): Record<Group, PrRow[]> {
  const out: Record<Group, PrRow[]> = { ready: [], fix: [], waiting: [] };
  for (const r of rows) out[groupOf(r)].push(r);
  const size = (r: PrRow) => (r.additions ?? 0) + (r.deletions ?? 0);
  out.ready.sort((a, b) => size(a) - size(b) || a.created_at.localeCompare(b.created_at));
  out.fix.sort((a, b) => a.created_at.localeCompare(b.created_at));
  out.waiting.sort((a, b) => a.created_at.localeCompare(b.created_at));
  return out;
}

/** Short facts for a row, in plain words, in the page's language. */
export function facts(r: PrRow, t: Dict = DICT.en): string[] {
  if (r.merge_state === "unreadable") return [t.stateUnreadable];
  if (!r.head_sha) return [t.stateNotRead];
  const out: string[] = [];
  out.push(r.review === "ok" ? t.reviewOk : r.review === "findings" ? t.reviewFindings : r.review === "unknown" ? t.reviewUnknown : r.review === "pending" ? t.reviewPending : t.reviewNone);
  out.push(r.checks === "pass" ? t.testsPass : r.checks === "fail" ? t.testsFail : r.checks === "pending" ? t.testsPending : t.testsNone);
  if (r.merge_state === "dirty") out.push(t.conflict);
  else if (r.merge_state === "behind") out.push(t.behind);
  else if (r.merge_state === "blocked") out.push(t.blocked);
  out.push(t.size(r.changed_files, r.additions, r.deletions));
  return out;
}
