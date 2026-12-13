-- Mail sent to support@gradharbour.com (server/support-inbox.mjs, docs/OPERATIONS.md): one row per message, with the
-- customer thread or public enquiry it became. Bodies are capped at 20000 characters; attachments are only counted.
-- status: 'accepted' (read), 'rejected' (failed SPF/DKIM, over 1 MB or sent to another address: no thread, no enquiry).
-- Adds a table and an index only.
CREATE TABLE inbound_mail (
  id TEXT PRIMARY KEY NOT NULL,
  message_id TEXT UNIQUE,
  from_address TEXT NOT NULL,
  subject TEXT,
  body TEXT CHECK (body IS NULL OR length(body) <= 20000),
  candidate_id TEXT REFERENCES candidates(id),
  support_message_id TEXT,
  enquiry_id TEXT,
  attachments INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'accepted' CHECK (status IN ('accepted', 'rejected', 'duplicate')),
  received_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX inbound_mail_candidate ON inbound_mail (candidate_id, received_at);
