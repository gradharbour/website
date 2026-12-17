-- Hiring contacts for the team (job engine v2, sub-project P4, 17 Dec 2026). Adds three tables only.
-- Work addresses of HR, talent and hiring-manager contacts, copied one way from the DSM Ops Console through
-- POST /api/agent/contacts. Never a personal webmail address, never a contact marked do-not-contact. Staff only.
CREATE TABLE hiring_contacts (
  id TEXT PRIMARY KEY NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(email) BETWEEN 6 AND 254),
  full_name TEXT CHECK (full_name IS NULL OR length(full_name) BETWEEN 1 AND 120),
  title TEXT CHECK (title IS NULL OR length(title) BETWEEN 1 AND 160),
  company TEXT NOT NULL CHECK (length(company) BETWEEN 1 AND 160),
  company_domain TEXT NOT NULL CHECK (length(company_domain) BETWEEN 3 AND 253),
  kind TEXT NOT NULL CHECK (kind IN ('hr','talent','hiring-manager','inbox','other')),
  job_function TEXT CHECK (job_function IS NULL OR length(job_function) BETWEEN 1 AND 40),
  verification TEXT NOT NULL CHECK (verification IN ('printed','vendor','pattern','unknown')),
  source TEXT CHECK (source IS NULL OR length(source) BETWEEN 1 AND 60),
  synced_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX hiring_contacts_domain_idx ON hiring_contacts (company_domain);
--> statement-breakpoint
-- The do-not-contact list, kept forever (S.I. 336/2011): an address here is never stored as a contact again and never
-- gets a draft. source says where the opt-out was recorded; GET /api/agent/contacts/optouts returns them to the Ops Console.
CREATE TABLE hiring_contact_optouts (
  email TEXT PRIMARY KEY NOT NULL COLLATE NOCASE CHECK (length(email) BETWEEN 6 AND 254),
  source TEXT NOT NULL CHECK (source IN ('gradharbour','ops-console')),
  reason TEXT CHECK (reason IS NULL OR length(reason) BETWEEN 1 AND 200),
  recorded_by TEXT NOT NULL,
  recorded_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX hiring_contact_optouts_at_idx ON hiring_contact_optouts (recorded_at);
--> statement-breakpoint
-- One message per contact per role: a team member marks the draft as sent by hand. Software never sends.
CREATE TABLE hiring_contact_sends (
  id TEXT PRIMARY KEY NOT NULL,
  email TEXT NOT NULL COLLATE NOCASE CHECK (length(email) BETWEEN 6 AND 254),
  match_id TEXT NOT NULL,
  candidate_id TEXT NOT NULL,
  sent_by TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  UNIQUE (email, match_id)
);
--> statement-breakpoint
CREATE INDEX hiring_contact_sends_candidate_idx ON hiring_contact_sends (candidate_id);
