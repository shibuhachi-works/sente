-- Repos a person chose not to see on their page. Theirs alone: others who see the same repo are not affected, and
-- sente keeps reading it, so its urgent cards still show. Goes away with the repo's row when the repo is disconnected.
ALTER TABLE repos ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
