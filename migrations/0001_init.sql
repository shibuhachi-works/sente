-- Stage 1 tables. No tokens, keys or passwords are stored here.
-- Titles of private issues and PRs are stored, so every row is scoped to one user.

CREATE TABLE users (
  id              INTEGER PRIMARY KEY,          -- GitHub user id
  login           TEXT    NOT NULL,
  installation_id INTEGER,                      -- GitHub App installation
  created_at      TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE repos (
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  owner     TEXT    NOT NULL,
  name      TEXT    NOT NULL,
  PRIMARY KEY (user_id, owner, name)
);

CREATE TABLE cards (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  owner      TEXT    NOT NULL,
  repo       TEXT    NOT NULL,
  number     INTEGER NOT NULL,
  is_pr      INTEGER NOT NULL DEFAULT 0,
  title      TEXT    NOT NULL,                  -- title only, never the body or code
  url        TEXT    NOT NULL,
  labels     TEXT    NOT NULL DEFAULT '[]',     -- JSON array of label names (GitHub is the source of truth)
  kind       TEXT,                              -- decision / merge / human / review / routine
  created_at TEXT    NOT NULL,
  synced_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, owner, repo, number)
);

CREATE TABLE scores (
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  owner     TEXT    NOT NULL,
  repo      TEXT    NOT NULL,
  number    INTEGER NOT NULL,
  points    INTEGER NOT NULL,
  rank      INTEGER,                            -- today's order
  ai_delta  INTEGER NOT NULL DEFAULT 0,         -- AI adjustment, at most +-250
  ai_reason TEXT,                               -- required when ai_delta != 0
  PRIMARY KEY (user_id, owner, repo, number)
);

CREATE TABLE history (
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  owner    TEXT    NOT NULL,
  repo     TEXT    NOT NULL,
  number   INTEGER NOT NULL,
  action   TEXT    NOT NULL,                    -- done / hold / wait / skip
  at       TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX history_user_at ON history (user_id, at);

-- Cards that live outside GitHub (for example tasks in another tool). Owner's own instance only.
CREATE TABLE extra_cards (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id      TEXT    NOT NULL,
  title   TEXT    NOT NULL,
  url     TEXT,
  state   TEXT,
  PRIMARY KEY (user_id, id)
);
