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
