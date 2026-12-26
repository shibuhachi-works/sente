// GitHub App access. Tokens are made per use and never stored.

const API = "https://api.github.com";
const UA = "sente";

const b64u = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64uText = (s: string) => b64u(new TextEncoder().encode(s));

/** PEM (PKCS#8, "BEGIN PRIVATE KEY") to DER bytes. GitHub hands out PKCS#1; convert once with
 *  `openssl pkcs8 -topk8 -nocrypt -in app.pem -out app-pkcs8.pem` before `wrangler secret put`. */
export function pemToDer(pem: string): Uint8Array<ArrayBuffer> {
  if (!pem.includes("BEGIN PRIVATE KEY")) throw new Error("GITHUB_APP_PRIVATE_KEY must be PKCS#8 (BEGIN PRIVATE KEY)");
  const body = pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const bin = atob(body);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** The App's own JWT (RS256), valid for 9 minutes; backdated 60s for clock drift. */
export async function appJwt(appId: string, pem: string, now = Math.floor(Date.now() / 1000)): Promise<string> {
  const key = await crypto.subtle.importKey("pkcs8", pemToDer(pem), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const head = b64uText(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const body = b64uText(JSON.stringify({ iat: now - 60, exp: now + 540, iss: appId }));
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${b64u(new Uint8Array(sig))}`;
}

/** Counts outgoing requests so one Worker invocation stays under the platform's subrequest limit
 *  (Workers Free allows 50 external subrequests per invocation). */
export class Budget {
  left: number;
  constructor(left: number) { this.left = left; }
  take(): void {
    if (this.left <= 0) throw new BudgetExhausted();
    this.left--;
  }
}
export class BudgetExhausted extends Error {
  constructor() { super("subrequest budget used up"); }
}

async function gh<T>(path: string, token: string, init: RequestInit = {}, auth = "token", budget?: Budget): Promise<T> {
  budget?.take();
  const r = await fetch(API + path, {
    ...init,
    headers: { accept: "application/vnd.github+json", "user-agent": UA, authorization: `${auth} ${token}`, "x-github-api-version": "2022-11-28", ...(init.headers || {}) },
  });
  if (!r.ok) throw new Error(`GitHub ${r.status} on ${path.split("?")[0]}`);
  return (r.status === 204 ? null : await r.json()) as T;
}

/** A one-hour installation token, scoped to what the user installed the App on. */
export async function installationToken(appId: string, pem: string, installationId: number, budget?: Budget): Promise<string> {
  const jwt = await appJwt(appId, pem);
  const r = await gh<{ token: string }>(`/app/installations/${installationId}/access_tokens`, jwt, { method: "POST" }, "Bearer", budget);
  return r.token;
}

export type Repo = { owner: string; name: string };

/** Every repo of the installation. Follows all pages; throws BudgetExhausted rather than return a partial list. */
export async function installationRepos(token: string, budget?: Budget): Promise<Repo[]> {
  const out: Repo[] = [];
  for (let page = 1; ; page++) {
    const r = await gh<{ repositories: { name: string; owner: { login: string } }[] }>(`/installation/repositories?per_page=100&page=${page}`, token, {}, "token", budget);
    out.push(...r.repositories.map((x) => ({ owner: x.owner.login, name: x.name })));
    if (r.repositories.length < 100) break;
  }
  return out;
}

export type GhIssue = {
  number: number; title: string; html_url: string; created_at: string; updated_at?: string;
  labels: ({ name?: string } | string)[]; pull_request?: unknown; assignees?: { login?: string }[] | null;
};

export const PAGE = 100;

/** Lower-cased logins from a GitHub list of users, ignoring anything without one. */
export function logins(list: { login?: string }[] | null | undefined): string[] {
  return Array.isArray(list) ? list.map((u) => String(u?.login || "").toLowerCase()).filter(Boolean) : [];
}

/** One page of a repo's open issues and PRs, oldest first so new items land on later pages. */
export async function issuesPage(token: string, repo: Repo, page: number, budget?: Budget): Promise<GhIssue[]> {
  return gh<GhIssue[]>(`/repos/${repo.owner}/${repo.name}/issues?state=open&sort=created&direction=asc&per_page=${PAGE}&page=${page}`, token, {}, "token", budget);
}

/** Numbers of issues and PRs closed since `since` (ISO time). Follows every page. */
export async function closedSince(token: string, repo: Repo, since: string, budget?: Budget): Promise<number[]> {
  const out: number[] = [];
  for (let page = 1; ; page++) {
    const r = await closedPage(token, repo, since, page, budget);
    out.push(...r.map((i) => i.number));
    if (r.length < PAGE) return out;
  }
}

/** One page of issues and PRs closed (updated) since `since`, least recently updated first. */
export async function closedPage(token: string, repo: Repo, since: string, page: number, budget?: Budget): Promise<GhIssue[]> {
  return gh<GhIssue[]>(`/repos/${repo.owner}/${repo.name}/issues?state=closed&sort=updated&direction=asc&since=${encodeURIComponent(since)}&per_page=${PAGE}&page=${page}`, token, {}, "token", budget);
}

/** Every open issue and PR of a repo. Throws BudgetExhausted rather than return a partial list. */
export async function openIssues(token: string, repo: Repo, budget?: Budget): Promise<GhIssue[]> {
  const out: GhIssue[] = [];
  for (let page = 1; ; page++) {
    const r = await issuesPage(token, repo, page, budget);
    out.push(...r);
    if (r.length < PAGE) return out;
  }
}

/** The labels an issue or PR has on GitHub right now. */
export async function currentLabels(token: string, repo: Repo, number: number): Promise<string[]> {
  const out: string[] = [];
  for (let page = 1; ; page++) {
    const r = await gh<{ name: string }[]>(`/repos/${repo.owner}/${repo.name}/issues/${number}/labels?per_page=100&page=${page}`, token);
    out.push(...r.map((l) => l.name));
    if (r.length < 100) return out;
  }
}

export async function addLabels(token: string, repo: Repo, number: number, labels: string[]): Promise<void> {
  if (labels.length) await gh(`/repos/${repo.owner}/${repo.name}/issues/${number}/labels`, token, { method: "POST", body: JSON.stringify({ labels }) });
}

/** Close an issue with GitHub's reason: completed (done) or not_planned (won't do). */
export async function closeIssue(token: string, repo: Repo, number: number, reason: "completed" | "not_planned"): Promise<void> {
  await gh(`/repos/${repo.owner}/${repo.name}/issues/${number}`, token, { method: "PATCH", body: JSON.stringify({ state: "closed", state_reason: reason }) });
}

export async function removeLabel(token: string, repo: Repo, number: number, label: string, okIfMissing = false): Promise<void> {
  try {
    await gh(`/repos/${repo.owner}/${repo.name}/issues/${number}/labels/${encodeURIComponent(label)}`, token, { method: "DELETE" });
  } catch (e) {
    if (!(okIfMissing && e instanceof Error && e.message.startsWith("GitHub 404"))) throw e;
  }
}

export type RepoAccess = Repo & { canWrite: boolean; canMerge: boolean };
export type Access = { id: number; repos: RepoAccess[] | null };

/** Login (user-to-server): exchange the OAuth code, read who the user is, and for every installation of the App
 *  that the user can see, the repos the user can reach through it. GitHub answers that last list with the user's
 *  own access, so an organization's installation shows only repos this person may read, with their permissions.
 *  The user token is used for these reads only and then dropped. An installation whose list could not be read
 *  in full within `budget` comes back with repos: null, so the caller keeps its earlier list. */
export async function loginUser(clientId: string, clientSecret: string, code: string, budget = new Budget(40)): Promise<{ id: number; login: string; installations: Access[]; requests: number }> {
  budget.take();
  const r = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json", "user-agent": UA },
    body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code }),
  });
  const t = (await r.json()) as { access_token?: string };
  if (!t.access_token) throw new Error("GitHub login failed");
  const start = budget.left + 1;
  const user = await gh<{ id: number; login: string }>("/user", t.access_token, {}, "Bearer", budget);
  const ids: number[] = [];
  for (let page = 1; ; page++) {
    const inst = await gh<{ installations: { id: number }[] }>(`/user/installations?per_page=100&page=${page}`, t.access_token, {}, "Bearer", budget);
    ids.push(...inst.installations.map((i) => i.id));
    if (inst.installations.length < 100) break;
  }
  const installations: Access[] = [];
  for (const id of ids) {
    try {
      installations.push({ id, repos: await userReposVia(t.access_token, id, budget) });
    } catch (e) {
      if (!(e instanceof BudgetExhausted)) throw e;
      installations.push({ id, repos: null });
    }
  }
  return { id: user.id, login: user.login, installations, requests: start - budget.left };
}

type GhRepo = { name: string; owner: { login: string }; permissions?: { admin?: boolean; maintain?: boolean; push?: boolean; triage?: boolean } };

/** Repos the user can reach through one installation, with whether they may change labels (triage or more)
 *  and whether they may merge (write or more). */
export async function userReposVia(userToken: string, installationId: number, budget?: Budget): Promise<RepoAccess[]> {
  const out: RepoAccess[] = [];
  for (let page = 1; ; page++) {
    const r = await gh<{ repositories: GhRepo[] }>(`/user/installations/${installationId}/repositories?per_page=100&page=${page}`, userToken, {}, "Bearer", budget);
    out.push(...r.repositories.map((x) => ({ owner: x.owner.login, name: x.name, canWrite: canWrite(x.permissions), canMerge: canMerge(x.permissions) })));
    if (r.repositories.length < 100) return out;
  }
}

export function canWrite(p: GhRepo["permissions"]): boolean {
  return !!(p && (p.admin || p.maintain || p.push || p.triage));
}

/** Merging needs write access or more on GitHub; triage only sorts. */
export function canMerge(p: GhRepo["permissions"]): boolean {
  return !!(p && (p.admin || p.maintain || p.push));
}

// --- PR state, for the PR list and the merge button. Titles and numbers only; never bodies, comments or code.

/** Review bots whose word sente reads. Only their own comments and reviews count; a login ending in [bot] cannot be taken by a person. */
export const REVIEW_BOTS = ["chatgpt-codex-connector[bot]"];

export type PrState = {
  head_sha: string; merge_state: string; checks: "pass" | "fail" | "pending" | "none";
  review: "ok" | "findings" | "pending" | "none" | "unknown"; review_comments: number; additions: number; deletions: number; changed_files: number;
  reviewers: string[]; // logins asked to review, lower-cased
};

type GhPull = {
  state: string; merged?: boolean; head: { sha: string }; base?: { ref?: string }; mergeable_state?: string;
  review_comments?: number; additions?: number; deletions?: number; changed_files?: number;
  requested_reviewers?: { login?: string }[] | null;
};

/** The PR as GitHub has it right now (one request). */
export async function getPull(token: string, repo: Repo, number: number, budget?: Budget): Promise<GhPull> {
  return gh<GhPull>(`/repos/${repo.owner}/${repo.name}/pulls/${number}`, token, {}, "token", budget);
}

/** The first 100 changed files of a PR, with their patches where GitHub gives them (one request). `more` comes
 *  from GitHub's own paging on this answer, so it holds even when the copied file count is old or missing. */
export async function pullFiles(token: string, repo: Repo, number: number, budget?: Budget): Promise<{ files: import("./diff.ts").GhFile[]; more: boolean }> {
  budget?.take();
  const path = `/repos/${repo.owner}/${repo.name}/pulls/${number}/files?per_page=100`;
  const r = await fetch(API + path, {
    headers: { accept: "application/vnd.github+json", "user-agent": UA, authorization: `token ${token}`, "x-github-api-version": "2022-11-28" },
  });
  if (!r.ok) throw new Error(`GitHub ${r.status} on ${path.split("?")[0]}`);
  const files = await r.json();
  return { files: Array.isArray(files) ? files : [], more: hasNextPage(r.headers.get("link")) };
}

/** The description of an issue or PR as GitHub has it right now (one request; GitHub answers both on this path).
 *  A redirect is refused: an issue moved to another repo would answer with that repo's text, which this person may
 *  not be allowed to read. */
export async function issueBody(token: string, repo: Repo, number: number, budget?: Budget): Promise<string | null> {
  return (await gh<{ body?: string | null }>(`/repos/${repo.owner}/${repo.name}/issues/${number}`, token, { redirect: "manual" }, "token", budget)).body ?? null;
}

/** Whether a GitHub Link header names a next page. */
export function hasNextPage(link: string | null): boolean {
  return !!link && link.split(",").some((p) => /;\s*rel="next"/.test(p));
}

const FAILED = new Set(["failure", "timed_out", "cancelled", "action_required", "startup_failure", "stale"]);

/** Check runs and commit statuses on one commit, as one result. `runsTotal` is how many check runs GitHub has
 *  in all; when the list read is shorter, the unread ones could be failing, so the result is never "pass". */
export function checksResult(runs: { status: string; conclusion: string | null }[], combined: { state: string; total_count: number }, runsTotal = runs.length): PrState["checks"] {
  if (runs.some((r) => r.status === "completed" && r.conclusion && FAILED.has(r.conclusion)) || (combined.total_count > 0 && ["failure", "error"].includes(combined.state))) return "fail";
  if (runsTotal > runs.length) return "pending";
  if (runs.some((r) => r.status !== "completed") || (combined.total_count > 0 && combined.state === "pending")) return "pending";
  return runs.length || combined.total_count ? "pass" : "none";
}

type Review = { user?: { login?: string } | null; commit_id?: string };
type Comment = { user?: { login?: string } | null; body?: string };
type ReviewRun = { commit_sha?: string; status?: string; has_unresolved_findings?: boolean | null };

const isBot = (u?: { login?: string } | null) => REVIEW_BOTS.includes(u?.login ?? "");

/** The state the review bot keeps in its summary comment: which commit each review ran on and how it ended. */
function botState(body: string): { code_review?: ReviewRun; security_review?: ReviewRun } | null {
  const m = body.match(/<!--\s*codex-review-state:v1\s+([\s\S]*?)\s*-->/);
  if (!m) return null;
  const json = m[1].replace(/&#123;/g, "{").replace(/&#125;/g, "}").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  try { return JSON.parse(json); } catch { return null; }
}

/** The review bot's verdict on the PR's current head, from records that name that exact commit. A thumbs-up
 *  or a commit's own date can't be used: neither says which commit was reviewed, and a commit's date is
 *  whatever its author wrote.
 *  - A bot review on the head commit means findings (the bot writes a review only when it has some).
 *  - Otherwise the bot's summary comment, when there is one, decides: ok only when the code review, and the
 *    security review if one ran, both finished on the head commit with nothing left open (null counts as nothing).
 *  - Receipts ("Didn't find any major issues") name only the first 10 digits of the commit, which anyone can
 *    match with a new commit, so they never count as ok on their own.
 *  If the bot has reviewed the PR but not yet this commit (still running, or only older commits), the verdict is
 *  pending, which keeps the PR out of the ready group. None means the bot has not looked at this PR at all. */
export function reviewResult(sha: string, reviews: Review[], comments: Comment[]): { review: PrState["review"]; count: number } {
  const onHead = reviews.filter((r) => isBot(r.user) && r.commit_id === sha).length;
  if (onHead) return { review: "findings", count: onHead };
  const mine = comments.filter((c) => isBot(c.user) && typeof c.body === "string");
  const states = mine.map((c) => botState(c.body!)).filter((x): x is NonNullable<ReturnType<typeof botState>> => !!x);
  if (states.length) {
    const st = states[states.length - 1];
    const done = (r?: ReviewRun) => !!r && r.commit_sha === sha && r.status === "completed";
    const cr = st.code_review, sr = st.security_review;
    if (done(cr) && cr!.has_unresolved_findings === true) return { review: "findings", count: 0 };
    if (done(sr) && sr!.has_unresolved_findings === true) return { review: "findings", count: 0 };
    // A finished review with nothing found can leave has_unresolved_findings as null (the bot does this for a
    // clean security review), so "finished on the head and not true" is clean.
    const clean = (r?: ReviewRun) => done(r) && r!.has_unresolved_findings !== true;
    // A review still running, or one that covers only an older commit, is pending: not ready yet.
    return { review: clean(cr) && (!sr || clean(sr)) ? "ok" : "pending", count: 0 };
  }
  // The bot has looked at this PR, but nothing names this exact commit as clean: pending. No sign of the bot at all: none.
  const seen = mine.length > 0 || reviews.some((r) => isBot(r.user));
  return { review: seen ? "pending" : "none", count: 0 };
}

const REVIEW_PAGES = 3;

/** What sente shows for a PR: GitHub's merge state, checks, review and change sizes (five requests, more only
 *  for a PR with over 100 reviews or comments). */
export async function prState(token: string, repo: Repo, number: number, budget?: Budget, pull?: GhPull): Promise<PrState> {
  const pr = pull ?? await getPull(token, repo, number, budget);
  const sha = pr.head.sha;
  const base = `/repos/${repo.owner}/${repo.name}`;
  const runs = await gh<{ total_count: number; check_runs: { status: string; conclusion: string | null }[] }>(`${base}/commits/${sha}/check-runs?per_page=100`, token, {}, "token", budget);
  const combined = await gh<{ state: string; total_count: number }>(`${base}/commits/${sha}/status`, token, {}, "token", budget);
  // Reviews come oldest first, 100 to a page, so the bot's latest one can be on a later page. Read up to
  // REVIEW_PAGES pages; if there are still more, the verdict is "unknown", which keeps the PR out of the ready group.
  const reviews: Review[] = [];
  let complete = false;
  for (let page = 1; page <= REVIEW_PAGES; page++) {
    const r = await gh<Review[]>(`${base}/pulls/${number}/reviews?per_page=100&page=${page}`, token, {}, "token", budget);
    reviews.push(...r);
    if (r.length < 100) { complete = true; break; }
  }
  // The bot's comments, too, come oldest first, 100 to a page; read them the same way.
  const comments: Comment[] = [];
  let allComments = false;
  for (let page = 1; page <= REVIEW_PAGES; page++) {
    const r = await gh<Comment[]>(`${base}/issues/${number}/comments?per_page=100&page=${page}`, token, {}, "token", budget);
    comments.push(...r);
    if (r.length < 100) { allComments = true; break; }
  }
  let rv = complete ? reviewResult(sha, reviews, comments) : { review: "unknown" as const, count: 0 };
  // Unread comments could hold the bot's latest word; without it, the verdict is unknown rather than ok or none.
  if (!allComments && rv.review !== "findings") rv = { review: "unknown", count: 0 };
  return {
    head_sha: sha, merge_state: pr.mergeable_state || "unknown", checks: checksResult(runs.check_runs, combined, runs.total_count),
    review: rv.review, review_comments: rv.count,
    additions: pr.additions ?? 0, deletions: pr.deletions ?? 0, changed_files: pr.changed_files ?? 0,
    reviewers: logins(pr.requested_reviewers),
  };
}

export type MergeMethod = "merge" | "squash" | "rebase";

/** The first merge method the repository allows, in GitHub's own order (merge commit, squash, rebase). */
export function mergeMethodOf(r: { allow_merge_commit?: boolean; allow_squash_merge?: boolean; allow_rebase_merge?: boolean }): MergeMethod | null {
  if (r.allow_merge_commit !== false) return "merge";
  if (r.allow_squash_merge !== false) return "squash";
  if (r.allow_rebase_merge !== false) return "rebase";
  return null;
}

/** Merge a PR with a method the repository allows, only if its head is still `sha` (GitHub refuses with 409 otherwise). */
export async function mergePull(token: string, repo: Repo, number: number, sha: string): Promise<void> {
  const r = await gh<{ allow_merge_commit?: boolean; allow_squash_merge?: boolean; allow_rebase_merge?: boolean }>(`/repos/${repo.owner}/${repo.name}`, token);
  const method = mergeMethodOf(r);
  if (!method) throw new Error("GitHub repo allows no merge method");
  await gh(`/repos/${repo.owner}/${repo.name}/pulls/${number}/merge`, token, { method: "PUT", body: JSON.stringify({ sha, merge_method: method }) });
}

/** Whether `login` may merge in the repo right now, as GitHub says at this moment (Metadata read).
 *  `permission` maps maintain to write and triage to read, so write or admin means write access or more. */
export async function mergeRole(token: string, repo: Repo, login: string): Promise<"admin" | "write" | null> {
  try {
    const r = await gh<{ permission?: string }>(`/repos/${repo.owner}/${repo.name}/collaborators/${encodeURIComponent(login)}/permission`, token);
    return r.permission === "admin" || r.permission === "write" ? r.permission : null;
  } catch {
    return null; // not a collaborator any more, a renamed account, or GitHub could not answer: no merge
  }
}

/** Whether GitHub says right now that this login may read the repo (any role, read upward). Used before showing
 *  live content such as a PR's changes, since repo access copied at sign-in can be days old. */
export async function canRead(token: string, repo: Repo, login: string): Promise<boolean> {
  try {
    const r = await gh<{ permission?: string }>(`/repos/${repo.owner}/${repo.name}/collaborators/${encodeURIComponent(login)}/permission`, token);
    return ["admin", "maintain", "write", "triage", "read"].includes(r.permission || "");
  } catch {
    return false; // not a collaborator any more, a renamed account, or GitHub could not answer: show nothing
  }
}

/** True when the branch has branch protection or any ruleset on it. Such rules can name who may merge or
 *  push (repo admins included), and the App may be on a bypass list where the person is not. sente can't read
 *  a person's standing under those rules, so it merges nothing on such a branch; GitHub's own page still can.
 *  When GitHub cannot answer, the branch counts as guarded. The one answer read as "no rules" is GitHub's
 *  refusal to list rulesets because the plan has none (a private repo on a free plan): there, none can apply. */
export async function branchGuarded(token: string, repo: Repo, ref: string): Promise<boolean> {
  if (!ref) return true;
  const base = `/repos/${repo.owner}/${repo.name}`;
  const b = encodeURIComponent(ref);
  try {
    const br = await gh<{ protected?: boolean }>(`${base}/branches/${b}`, token);
    if (br.protected !== false) return true;
    const r = await fetch(`${API}${base}/rules/branches/${b}?per_page=1`, {
      headers: { accept: "application/vnd.github+json", "user-agent": UA, authorization: `token ${token}`, "x-github-api-version": "2022-11-28" },
    });
    if (r.status === 403) {
      const body = (await r.json().catch(() => ({}))) as { message?: string };
      return !/^Upgrade to GitHub Pro/.test(body.message ?? "");
    }
    if (!r.ok) return true;
    const rules = await r.json();
    return !Array.isArray(rules) || rules.length > 0;
  } catch {
    return true;
  }
}
