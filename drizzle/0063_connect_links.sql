-- A customer connects their Gmail by a button in an email (server/connect-link.mjs). One link for a customer: a new email ends the one before. Of the link only its
-- hash is here. A mailbox that is connected from now on can be read and not sent from; one that was connected before keeps what it may do.
CREATE TABLE connect_links (
  candidate_id TEXT PRIMARY KEY NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  mail_id TEXT NOT NULL,
  asked_at TEXT NOT NULL,
  asked_by TEXT NOT NULL,
  opened_at TEXT,
  wrong_at TEXT,
  used_at TEXT,
  ended_at TEXT
);
--> statement-breakpoint
ALTER TABLE job_mailboxes ADD COLUMN can_send INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
-- How many people ever connected a Gmail (Google allows 100 before it reviews our app): a number and no names, so it stays when a customer is deleted.
INSERT OR IGNORE INTO automation_state (key, value, updated_at) SELECT 'google-connections', CAST(COUNT(*) AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM job_mailboxes HAVING COUNT(*) > 0;
