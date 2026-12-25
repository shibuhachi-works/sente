-- Letting a person's AI read their cards (MCP, read only), with OAuth. No token is stored as it is: only its
-- SHA-256, so a copy of this database cannot be used to read anyone's cards.

-- Apps that registered themselves (OAuth dynamic client registration). Public clients: no secret.
CREATE TABLE oauth_clients (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,                     -- the name the app gave itself; shown as such, never trusted
  redirect_uris TEXT NOT NULL,                     -- JSON list, matched exactly
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX oauth_clients_created ON oauth_clients (created_at);

-- One-time codes between "Allow" on sente's page and the app's token request. Live for two minutes.
CREATE TABLE oauth_codes (
  hash         TEXT PRIMARY KEY,
  client_id    TEXT NOT NULL,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  redirect_uri TEXT NOT NULL,
  challenge    TEXT NOT NULL,                      -- PKCE S256
  expires_at   TEXT NOT NULL
);

-- One row per connected AI. Removing the row disconnects it at once.
CREATE TABLE ai_grants (
  id                 TEXT PRIMARY KEY,
  user_id            INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id          TEXT NOT NULL,
  client_name        TEXT NOT NULL,
  access_hash        TEXT NOT NULL UNIQUE,
  access_expires_at  TEXT NOT NULL,
  refresh_hash       TEXT NOT NULL UNIQUE,
  refresh_expires_at TEXT NOT NULL,
  created_at         TEXT NOT NULL DEFAULT (datetime('now')),
  last_used_at       TEXT,
  calls_minute       TEXT,                         -- for the per-minute limit
  calls              INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX ai_grants_user ON ai_grants (user_id);

-- Refresh tokens already used up. One showing up again means someone else has a copy: the connection ends.
CREATE TABLE ai_spent_refresh (
  hash     TEXT PRIMARY KEY,
  grant_id TEXT NOT NULL REFERENCES ai_grants(id) ON DELETE CASCADE
);
CREATE INDEX ai_spent_refresh_grant ON ai_spent_refresh (grant_id);
