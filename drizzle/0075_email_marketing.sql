-- Emails with tips and offers to people who agreed to them (docs/EMAIL-MARKETING.md; server/mailings.mjs). Only additions.
-- candidates.tips: what the person answered to "Career tips and offers by email?" in their dashboard, 'yes' or 'no', and tips_at: when. Empty: not answered.
-- Whether somebody may get such an email stands in Contacts (crm_people.consent = 'opt_in'), whatever way they said it.
-- mailings: one email that the team wrote, to whom it goes and how far it is. people: how many it was made for; sent, failed, skipped (they took their consent back before it went) and
-- unsubscribed (through the link in this email) are numbers that stay when the rows of mailing_sends are gone.
-- mailing_sends: one row for each person of a mailing. lot: the ones that went to the sender in one call, so the same call can be made again without a second email.
ALTER TABLE candidates ADD COLUMN tips TEXT CHECK (tips IS NULL OR tips IN ('yes', 'no'));
--> statement-breakpoint
ALTER TABLE candidates ADD COLUMN tips_at TEXT;
--> statement-breakpoint
CREATE TABLE mailings (
  id TEXT PRIMARY KEY NOT NULL,
  subject TEXT NOT NULL CHECK (length(subject) BETWEEN 1 AND 120),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 5000),
  link TEXT CHECK (link IS NULL OR length(link) <= 40),
  audience TEXT NOT NULL CHECK (json_valid(audience)),
  state TEXT NOT NULL CHECK (state IN ('going', 'stopped', 'done')),
  people INTEGER NOT NULL DEFAULT 0,
  sent INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0,
  skipped INTEGER NOT NULL DEFAULT 0,
  unsubscribed INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  by_email TEXT NOT NULL,
  created_at TEXT NOT NULL,
  over_at TEXT
);
--> statement-breakpoint
CREATE INDEX mailings_newest ON mailings (created_at);
--> statement-breakpoint
CREATE TABLE mailing_sends (
  id TEXT PRIMARY KEY NOT NULL,
  mailing_id TEXT NOT NULL REFERENCES mailings(id) ON DELETE CASCADE,
  person_id TEXT NOT NULL,
  email TEXT NOT NULL,
  first_name TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'sending', 'sent', 'failed', 'skipped')),
  lot TEXT,
  tried_at TEXT,
  sent_at TEXT,
  left_at TEXT,
  made_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX mailing_sends_person ON mailing_sends (mailing_id, person_id);
--> statement-breakpoint
CREATE INDEX mailing_sends_email ON mailing_sends (email, sent_at);
--> statement-breakpoint
CREATE INDEX mailing_sends_sent ON mailing_sends (sent_at);
