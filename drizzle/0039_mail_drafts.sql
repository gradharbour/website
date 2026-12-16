-- Customer email drafts that wait for a team member's approval (server/customer-mail.mjs; audit items 32-36). Adds one table
-- only. Nothing in it is sent until a team member presses Send in Operations > Messages > Emails to approve.
-- source_key: what the draft is about (for example app-sent:<application id>), so the same draft is never made twice.
-- kind: the draft type. marketing: 1 for tips and offers (sent only while the person's marketing_opt_in is 1).
-- state: draft (waiting), sending (a team member pressed Send), sent, discarded, failed (the sender refused it; last_error says why).
CREATE TABLE mail_drafts (
  id TEXT PRIMARY KEY NOT NULL,
  source_key TEXT NOT NULL UNIQUE CHECK (length(source_key) <= 200),
  kind TEXT NOT NULL CHECK (length(kind) BETWEEN 1 AND 60),
  marketing INTEGER NOT NULL DEFAULT 0 CHECK (marketing IN (0, 1)),
  candidate_id TEXT REFERENCES candidates(id) ON DELETE CASCADE,
  lead_id TEXT REFERENCES funnel_leads(id) ON DELETE CASCADE,
  to_email TEXT NOT NULL CHECK (length(to_email) <= 254),
  subject TEXT NOT NULL CHECK (length(subject) BETWEEN 1 AND 180),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 12000),
  state TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'sending', 'sent', 'discarded', 'failed')),
  created_at TEXT NOT NULL,
  decided_by TEXT,
  decided_at TEXT,
  sent_at TEXT,
  last_error TEXT CHECK (last_error IS NULL OR length(last_error) <= 200)
);
--> statement-breakpoint
CREATE INDEX mail_drafts_state ON mail_drafts(state, created_at);
--> statement-breakpoint
CREATE INDEX mail_drafts_candidate ON mail_drafts(candidate_id);
--> statement-breakpoint
CREATE INDEX mail_drafts_lead ON mail_drafts(lead_id);
