-- Whose turn a card is: the GitHub logins it is assigned to, and for a PR the logins asked to review it.
-- Only logins are kept, lower-cased, as JSON lists. The page compares them with the signed-in person's login.

ALTER TABLE cards ADD COLUMN assignees TEXT NOT NULL DEFAULT '[]';
ALTER TABLE cards_stage ADD COLUMN assignees TEXT NOT NULL DEFAULT '[]';
ALTER TABLE pr_status ADD COLUMN reviewers TEXT NOT NULL DEFAULT '[]';
