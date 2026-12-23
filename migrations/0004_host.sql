-- Which code host a card came from. Only GitHub is supported today; the column keeps cards, scores and the
-- sorting history from being shaped around GitHub alone, so another host can be added later without a rebuild.
-- Every existing row came from GitHub, so it gets 'github'. The host is part of each key.
-- SQLite cannot change a primary key in place, so these tables are rebuilt and their rows copied over.

PRAGMA defer_foreign_keys = true;

CREATE TABLE repos_new (
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  host            TEXT    NOT NULL DEFAULT 'github',
  owner           TEXT    NOT NULL,
  name            TEXT    NOT NULL,
  synced_at       TEXT,
  scan_started_at TEXT,
  next_page       INTEGER,
  lease_until     TEXT,
  closed_shift    INTEGER NOT NULL DEFAULT 0,
  installation_id INTEGER,
  can_write       INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, host, owner, name)
);
INSERT INTO repos_new (user_id, host, owner, name, synced_at, scan_started_at, next_page, lease_until, closed_shift, installation_id, can_write)
  SELECT user_id, 'github', owner, name, synced_at, scan_started_at, next_page, lease_until, closed_shift, installation_id, can_write FROM repos;
DROP TABLE repos;
ALTER TABLE repos_new RENAME TO repos;

CREATE TABLE cards_new (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  host       TEXT    NOT NULL DEFAULT 'github',
  owner      TEXT    NOT NULL,
  repo       TEXT    NOT NULL,
  number     INTEGER NOT NULL,
  is_pr      INTEGER NOT NULL DEFAULT 0,
  title      TEXT    NOT NULL,                  -- title only, never the body or code
  url        TEXT    NOT NULL,
  labels     TEXT    NOT NULL DEFAULT '[]',     -- JSON array of label names (the host is the source of truth)
  kind       TEXT,                              -- decision / merge / human / review / routine
  created_at TEXT    NOT NULL,
  synced_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, host, owner, repo, number)
);
INSERT INTO cards_new (user_id, host, owner, repo, number, is_pr, title, url, labels, kind, created_at, synced_at)
  SELECT user_id, 'github', owner, repo, number, is_pr, title, url, labels, kind, created_at, synced_at FROM cards;
DROP TABLE cards;
ALTER TABLE cards_new RENAME TO cards;

CREATE TABLE cards_stage_new (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  host       TEXT    NOT NULL DEFAULT 'github',
  owner      TEXT    NOT NULL,
  repo       TEXT    NOT NULL,
  number     INTEGER NOT NULL,
  is_pr      INTEGER NOT NULL DEFAULT 0,
  title      TEXT    NOT NULL,
  url        TEXT    NOT NULL,
  labels     TEXT    NOT NULL DEFAULT '[]',
  kind       TEXT,
  created_at TEXT    NOT NULL,
  PRIMARY KEY (user_id, host, owner, repo, number)
);
INSERT INTO cards_stage_new (user_id, host, owner, repo, number, is_pr, title, url, labels, kind, created_at)
  SELECT user_id, 'github', owner, repo, number, is_pr, title, url, labels, kind, created_at FROM cards_stage;
DROP TABLE cards_stage;
ALTER TABLE cards_stage_new RENAME TO cards_stage;

CREATE TABLE scores_new (
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  host      TEXT    NOT NULL DEFAULT 'github',
  owner     TEXT    NOT NULL,
  repo      TEXT    NOT NULL,
  number    INTEGER NOT NULL,
  points    INTEGER NOT NULL,
  rank      INTEGER,                            -- today's order
  ai_delta  INTEGER NOT NULL DEFAULT 0,         -- AI adjustment, at most +-250
  ai_reason TEXT,                               -- required when ai_delta != 0
  PRIMARY KEY (user_id, host, owner, repo, number)
);
INSERT INTO scores_new (user_id, host, owner, repo, number, points, rank, ai_delta, ai_reason)
  SELECT user_id, 'github', owner, repo, number, points, rank, ai_delta, ai_reason FROM scores;
DROP TABLE scores;
ALTER TABLE scores_new RENAME TO scores;

-- history has no key to change; existing rows get 'github' from the default.
ALTER TABLE history ADD COLUMN host TEXT NOT NULL DEFAULT 'github';
