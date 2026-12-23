-- Merging from sente: who may merge in each repo (write, maintain or admin on GitHub; triage is not enough),
-- and a copy of each open PR's state for the PR list. Only state is kept: the head commit, GitHub's merge
-- state, check and review results, and change sizes. Never the PR body, comments or code.

ALTER TABLE repos ADD COLUMN can_merge INTEGER NOT NULL DEFAULT 0;

CREATE TABLE pr_status (
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  host            TEXT    NOT NULL DEFAULT 'github',
  owner           TEXT    NOT NULL,
  repo            TEXT    NOT NULL,
  number          INTEGER NOT NULL,
  head_sha        TEXT    NOT NULL,            -- the commit the state below is for; a merge must match it ('' when unreadable)
  merge_state     TEXT    NOT NULL,            -- GitHub's mergeable_state: clean, dirty, blocked, behind, unstable, unknown, ...
  checks          TEXT    NOT NULL,            -- pass / fail / pending / none (check runs and commit statuses together)
  review          TEXT    NOT NULL,            -- on the head commit: ok (the review bot's thumbs-up came after it) / findings (a bot review on it) / none / unknown (too many reviews to read)
  review_comments INTEGER NOT NULL DEFAULT 0,  -- how many bot reviews there are on the head commit
  additions       INTEGER NOT NULL DEFAULT 0,
  deletions       INTEGER NOT NULL DEFAULT 0,
  changed_files   INTEGER NOT NULL DEFAULT 0,
  checked_at      TEXT    NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, host, owner, repo, number)
);
