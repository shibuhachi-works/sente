import { logins, type GhIssue, type Repo } from "./github.ts";
import { GITHUB, type Host } from "./hosts.ts";

export { safeUrl } from "./hosts.ts";

export type Card = {
  host: Host; owner: string; repo: string; number: number; is_pr: boolean;
  title: string; url: string; labels: string[]; kind: string; created_at: string;
  assignees: string[]; // lower-cased logins
};

/** What kind of card an issue or PR is. Only titles and labels are read, never bodies. */
export function kindOf(isPr: boolean, labels: readonly string[]): string {
  if (labels.includes("decision-needed")) return "decision";
  if (labels.includes("human-task")) return "human";
  if (isPr) return labels.includes("merge-ready") ? "merge" : "review";
  return "issue";
}

export function toCard(repo: Repo, i: GhIssue): Card {
  // Sorted, so the same labels in another order do not look like a change.
  const labels = i.labels.map((l) => (typeof l === "string" ? l : l.name || "")).filter(Boolean).sort();
  const isPr = i.pull_request != null;
  return {
    host: GITHUB, owner: repo.owner, repo: repo.name, number: i.number, is_pr: isPr,
    title: i.title.slice(0, 300), url: i.html_url, labels, kind: kindOf(isPr, labels), created_at: i.created_at,
    assignees: logins(i.assignees),
  };
}
