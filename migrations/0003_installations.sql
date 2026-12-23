-- Organizations: a user may use every installation of the App they can see, but only the repos GitHub says they
-- can reach through it (read at login with their own token), and may change labels only where they can triage.

CREATE TABLE installations (
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  installation_id INTEGER NOT NULL,
  checked_at      TEXT,                        -- when login last read this installation's repo access in full
  sync_tried_at   TEXT,                        -- when a sync last started on it (installations take turns)
  PRIMARY KEY (user_id, installation_id)
);

ALTER TABLE repos ADD COLUMN installation_id INTEGER;
ALTER TABLE repos ADD COLUMN can_write INTEGER NOT NULL DEFAULT 0;
