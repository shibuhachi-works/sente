-- A number per user that goes up whenever something their page shows has changed, so an open page can ask "anything
-- new?" by reading one row instead of every card. Triggers keep it right whoever writes: the sync, a webhook or a button.

ALTER TABLE users ADD COLUMN rev INTEGER NOT NULL DEFAULT 0;

CREATE TRIGGER rev_card_new AFTER INSERT ON cards BEGIN
  UPDATE users SET rev = rev + 1 WHERE id = NEW.user_id;
END;

CREATE TRIGGER rev_card_changed AFTER UPDATE ON cards BEGIN
  UPDATE users SET rev = rev + 1 WHERE id = NEW.user_id;
END;

CREATE TRIGGER rev_card_gone AFTER DELETE ON cards BEGIN
  UPDATE users SET rev = rev + 1 WHERE id = OLD.user_id;
END;

CREATE TRIGGER rev_pr_new AFTER INSERT ON pr_status BEGIN
  UPDATE users SET rev = rev + 1 WHERE id = NEW.user_id;
END;

-- A PR's state is saved again every few minutes even when it is the same; only a real change counts.
CREATE TRIGGER rev_pr_changed AFTER UPDATE ON pr_status
WHEN OLD.head_sha IS NOT NEW.head_sha OR OLD.merge_state IS NOT NEW.merge_state OR OLD.checks IS NOT NEW.checks
  OR OLD.review IS NOT NEW.review OR OLD.additions IS NOT NEW.additions OR OLD.deletions IS NOT NEW.deletions
  OR OLD.changed_files IS NOT NEW.changed_files OR OLD.reviewers IS NOT NEW.reviewers
BEGIN
  UPDATE users SET rev = rev + 1 WHERE id = NEW.user_id;
END;
