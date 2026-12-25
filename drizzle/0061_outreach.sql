-- Emails to people who hire, for many customers (server/outreach.mjs, outreach-people.mjs, outreach-texts.mjs, outreach-read.mjs). Only adding.
-- The list of people is hiring_contacts. company_key: the name as names are compared (hcCompanyKey). invites: the address asks for applications.
-- upload_id: which upload of the team brought the row; what a person uploaded is never written over by a tool. mail_state: '' may be written to,
-- 'look' the website is only guessed, 'bounced' and 'left' never again. last_mail_at and rest_until: over all customers.
ALTER TABLE hiring_contacts ADD COLUMN company_key TEXT;
--> statement-breakpoint
ALTER TABLE hiring_contacts ADD COLUMN first_name TEXT CHECK (first_name IS NULL OR length(first_name) <= 60);
--> statement-breakpoint
ALTER TABLE hiring_contacts ADD COLUMN country TEXT CHECK (country IS NULL OR length(country) = 2);
--> statement-breakpoint
ALTER TABLE hiring_contacts ADD COLUMN tag TEXT CHECK (tag IS NULL OR length(tag) <= 60);
--> statement-breakpoint
ALTER TABLE hiring_contacts ADD COLUMN note TEXT CHECK (note IS NULL OR length(note) <= 300);
--> statement-breakpoint
ALTER TABLE hiring_contacts ADD COLUMN source_url TEXT CHECK (source_url IS NULL OR length(source_url) <= 500);
--> statement-breakpoint
ALTER TABLE hiring_contacts ADD COLUMN source_on TEXT CHECK (source_on IS NULL OR length(source_on) = 10);
--> statement-breakpoint
ALTER TABLE hiring_contacts ADD COLUMN invites INTEGER NOT NULL DEFAULT 0 CHECK (invites IN (0, 1));
--> statement-breakpoint
ALTER TABLE hiring_contacts ADD COLUMN upload_id TEXT CHECK (upload_id IS NULL OR length(upload_id) <= 160);
--> statement-breakpoint
ALTER TABLE hiring_contacts ADD COLUMN mail_state TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE hiring_contacts ADD COLUMN last_mail_at TEXT;
--> statement-breakpoint
ALTER TABLE hiring_contacts ADD COLUMN rest_until TEXT;
--> statement-breakpoint
CREATE INDEX hiring_contacts_key ON hiring_contacts (company_key);
--> statement-breakpoint
CREATE INDEX hiring_contacts_upload ON hiring_contacts (upload_id) WHERE upload_id IS NOT NULL;
--> statement-breakpoint
-- Who heard from us last week rests too.
UPDATE hiring_contacts SET last_mail_at = (SELECT MAX(s.sent_at) FROM hiring_contact_sends s WHERE s.email = hiring_contacts.email);
--> statement-breakpoint
-- What the team wrote down about one customer for these emails: on or off, the written yes for the mailbox, the best result in one sentence and the
-- line of the confirmed facts it came from, where they work now, and companies that are never written to for them.
ALTER TABLE applydesk_autopilot ADD COLUMN outreach_json TEXT CHECK (outreach_json IS NULL OR (length(outreach_json) <= 4000 AND json_valid(outreach_json)));
--> statement-breakpoint
-- A round: what a person chose, looked at and started. Whether it runs stands only here.
CREATE TABLE outreach_rounds (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  state TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'running', 'stopped', 'done')),
  choice_json TEXT NOT NULL CHECK (length(choice_json) <= 60000 AND json_valid(choice_json)),
  made_by TEXT NOT NULL,
  made_at TEXT NOT NULL,
  started_by TEXT,
  started_at TEXT,
  stopped_by TEXT,
  stopped_at TEXT
);
--> statement-breakpoint
-- One email. step: 0 the owner's test, 1 first, 2 follow-up, 3 an answer of ours. state: planned, held (a person has to look), sending (handed out),
-- unsure (no report came), sent, bounced, stopped. act names the hand-out; before_json holds the two days of the contact from before it. When a customer
-- is deleted the row of a sent email stays without them, for the limits and for the link that says no.
CREATE TABLE outreach_mails (
  id TEXT PRIMARY KEY NOT NULL,
  round_id TEXT REFERENCES outreach_rounds(id) ON DELETE CASCADE,
  candidate_id TEXT REFERENCES candidates(id) ON DELETE SET NULL,
  contact_id TEXT,
  email TEXT NOT NULL COLLATE NOCASE CHECK (length(email) <= 254),
  company TEXT NOT NULL,
  company_key TEXT,
  site TEXT,
  kind TEXT NOT NULL,
  step INTEGER NOT NULL DEFAULT 1,
  known INTEGER NOT NULL DEFAULT 0,
  match_id TEXT,
  job_id INTEGER,
  parent_id TEXT,
  wording INTEGER,
  subject TEXT NOT NULL CHECK (length(subject) <= 200),
  body TEXT NOT NULL CHECK (length(body) <= 8000),
  reason TEXT,
  cv_id TEXT,
  state TEXT NOT NULL DEFAULT 'planned' CHECK (state IN ('planned', 'held', 'sending', 'unsure', 'sent', 'bounced', 'stopped')),
  why TEXT,
  not_before TEXT,
  act TEXT UNIQUE,
  before_json TEXT,
  tries INTEGER NOT NULL DEFAULT 0,
  taken_at TEXT,
  sent_at TEXT,
  by_hand INTEGER NOT NULL DEFAULT 0,
  gmail_id TEXT,
  thread_id TEXT,
  rfc_id TEXT,
  token TEXT UNIQUE,
  answer TEXT,
  answer_text TEXT CHECK (answer_text IS NULL OR length(answer_text) <= 700),
  answer_from TEXT,
  answer_at TEXT,
  answered_by TEXT,
  made_at TEXT NOT NULL,
  changed_by TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE (round_id, email, step)
);
--> statement-breakpoint
CREATE INDEX outreach_mails_next ON outreach_mails (candidate_id, state, not_before);
--> statement-breakpoint
CREATE INDEX outreach_mails_taken ON outreach_mails (taken_at) WHERE taken_at IS NOT NULL;
--> statement-breakpoint
CREATE INDEX outreach_mails_mailbox ON outreach_mails (candidate_id, taken_at) WHERE taken_at IS NOT NULL;
--> statement-breakpoint
CREATE INDEX outreach_mails_email ON outreach_mails (email);
--> statement-breakpoint
CREATE INDEX outreach_mails_site ON outreach_mails (site) WHERE site IS NOT NULL;
--> statement-breakpoint
CREATE INDEX outreach_mails_key ON outreach_mails (company_key) WHERE company_key IS NOT NULL;
--> statement-breakpoint
CREATE INDEX outreach_mails_role ON outreach_mails (match_id) WHERE match_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX outreach_mails_parent ON outreach_mails (parent_id) WHERE parent_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX outreach_mails_answer ON outreach_mails (answer_at) WHERE answer IS NOT NULL;
