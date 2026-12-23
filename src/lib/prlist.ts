// The PR list: which group a PR is in, and the order within it. Pure functions, so they can be tested alone.

export type PrRow = {
  host: string; owner: string; repo: string; number: number; title: string; url: string; labels: string; created_at: string;
  can_merge: number;
  // From pr_status; null until sync has read the PR's state once.
  head_sha: string | null; merge_state: string | null; checks: string | null; review: string | null;
  review_comments: number | null; additions: number | null; deletions: number | null; changed_files: number | null;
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

/** Short facts for a row, in plain words. */
export function facts(r: PrRow): string[] {
  if (r.merge_state === "unreadable") return ["state could not be read"];
  if (!r.head_sha) return ["state not read yet"];
  const out: string[] = [];
  out.push(r.review === "ok" ? "review ✓" : r.review === "findings" ? "review: findings" : r.review === "unknown" ? "review: too many to read" : r.review === "pending" ? "review running" : "review –");
  out.push(r.checks === "pass" ? "tests ✓" : r.checks === "fail" ? "tests ✗" : r.checks === "pending" ? "tests running" : "no tests");
  if (r.merge_state === "dirty") out.push("conflict");
  else if (r.merge_state === "behind") out.push("behind base");
  else if (r.merge_state === "blocked") out.push("blocked by rules");
  out.push(`${r.changed_files} files · +${r.additions} −${r.deletions}`);
  return out;
}
