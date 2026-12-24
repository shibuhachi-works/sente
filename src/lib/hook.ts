// What a GitHub webhook event means for the cards. Pure, so it can be tested alone; index.ts applies the result.
// Only titles, labels, logins, numbers and states are taken from an event, never bodies, comments or code.

import { REVIEW_BOTS, type GhIssue, type Repo } from "./github.ts";

export type Change = {
  inst: number;
  repo: Repo;
  /** The issue or PR as the event gives it, and whether it belongs on the page now. */
  item?: { open: boolean; issue: GhIssue };
  /** PRs whose state (checks, review, merge state) has to be read again. */
  prs: number[];
  /** Or the commit whose PRs have to be, when the event names only the commit. */
  sha?: string;
};

type Payload = {
  action?: string;
  installation?: { id?: number };
  repository?: { name?: string; owner?: { login?: string } };
  issue?: GhIssue & { state?: string };
  pull_request?: GhIssue & { state?: string };
  changes?: { base?: unknown };
  comment?: { user?: { login?: string } | null };
  check_suite?: { head_sha?: string; pull_requests?: { number?: number }[] | null };
  sha?: string;
  state?: string;
};

// Labels and assignees do not touch a PR's state, so those events cost no request to GitHub.
const PR_STATE_ACTIONS = new Set(["opened", "reopened", "synchronize", "ready_for_review", "converted_to_draft", "review_requested", "review_request_removed"]);
const GONE = new Set(["closed", "deleted", "transferred"]);

export function readEvent(name: string | null, payload: unknown): Change | null {
  const p = (payload && typeof payload === "object" ? payload : {}) as Payload;
  const inst = p.installation?.id, owner = p.repository?.owner?.login, repoName = p.repository?.name;
  if (typeof inst !== "number" || !owner || !repoName) return null;
  const at = { inst, repo: { owner, name: repoName } };
  const action = p.action ?? "";
  const itemOf = (x: GhIssue & { state?: string }, isPr: boolean) => ({
    open: x.state === "open" && !GONE.has(action),
    issue: { number: x.number, title: String(x.title), html_url: x.html_url, created_at: x.created_at, labels: x.labels ?? [], assignees: x.assignees, ...(isPr ? { pull_request: {} } : {}) },
  });
  switch (name) {
    case "issues":
      return p.issue ? { ...at, item: itemOf(p.issue, false), prs: [] } : null;
    case "pull_request": {
      if (!p.pull_request) return null;
      const item = itemOf(p.pull_request, true);
      const again = item.open && (PR_STATE_ACTIONS.has(action) || (action === "edited" && !!p.changes?.base));
      return { ...at, item, prs: again ? [p.pull_request.number] : [] };
    }
    case "pull_request_review":
      return p.pull_request?.state === "open" ? { ...at, prs: [p.pull_request.number] } : null;
    case "issue_comment":
      // The review bot keeps its verdict in a comment. Nobody else's comment changes a card.
      return p.issue?.pull_request && p.issue.state === "open" && action !== "deleted" && REVIEW_BOTS.includes(p.comment?.user?.login ?? "")
        ? { ...at, prs: [p.issue.number] } : null;
    case "check_suite":
      return action === "completed" && p.check_suite?.head_sha ? { ...at, prs: [], sha: p.check_suite.head_sha } : null;
    case "status":
      return p.sha && p.state !== "pending" ? { ...at, prs: [], sha: p.sha } : null;
    default:
      return null;
  }
}
