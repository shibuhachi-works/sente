-- When each repo's cards were last copied in full. Sync goes oldest first and stops within a request budget.
ALTER TABLE repos ADD COLUMN synced_at TEXT;

-- A repo too big for one run is read across runs: when its scan started (null when none is under way), the next page,
-- the pages read so far (cards_stage), and a lease so two syncs never work on one repo at once.
ALTER TABLE repos ADD COLUMN scan_started_at TEXT;
ALTER TABLE repos ADD COLUMN next_page INTEGER;
ALTER TABLE repos ADD COLUMN lease_until TEXT;
-- Staged rows taken out because they closed, not yet allowed for when choosing the page to resume from.
ALTER TABLE repos ADD COLUMN closed_shift INTEGER NOT NULL DEFAULT 0;

CREATE TABLE cards_stage (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  owner      TEXT    NOT NULL,
  repo       TEXT    NOT NULL,
  number     INTEGER NOT NULL,
  is_pr      INTEGER NOT NULL DEFAULT 0,
  title      TEXT    NOT NULL,
  url        TEXT    NOT NULL,
  labels     TEXT    NOT NULL DEFAULT '[]',
  kind       TEXT,
  created_at TEXT    NOT NULL,
  PRIMARY KEY (user_id, owner, repo, number)
);

-- When a sync last started for each user, so the cron takes users in turn even when one has no repos.
ALTER TABLE users ADD COLUMN sync_tried_at TEXT;
