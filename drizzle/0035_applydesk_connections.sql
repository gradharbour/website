-- Apply Desk Connections (spec 2026-12-15-apply-desk-connections-design.md; server/applydesk-connections.mjs). Adds columns and a table only
-- (0032 and 0034 are live and are not touched). site: the named job site the vault row is for (linkedin, indeed, glassdoor, irishjobs,
-- jobs-ie, other); NULL on older rows, which are read from the host. status and attention_*: "Mark needs attention" with a short reason
-- (never a password or a code). last_revealed_by: who last revealed the password. received_at: when the customer sent it with a collect link.
ALTER TABLE applydesk_portal_accounts ADD COLUMN site TEXT CHECK (site IS NULL OR site IN ('linkedin', 'indeed', 'glassdoor', 'irishjobs', 'jobs-ie', 'other'));
--> statement-breakpoint
ALTER TABLE applydesk_portal_accounts ADD COLUMN status TEXT NOT NULL DEFAULT 'connected' CHECK (status IN ('connected', 'needs-attention'));
--> statement-breakpoint
ALTER TABLE applydesk_portal_accounts ADD COLUMN attention_reason TEXT CHECK (attention_reason IS NULL OR length(attention_reason) <= 200);
--> statement-breakpoint
ALTER TABLE applydesk_portal_accounts ADD COLUMN attention_at TEXT;
--> statement-breakpoint
ALTER TABLE applydesk_portal_accounts ADD COLUMN attention_by TEXT;
--> statement-breakpoint
ALTER TABLE applydesk_portal_accounts ADD COLUMN last_revealed_by TEXT;
--> statement-breakpoint
ALTER TABLE applydesk_portal_accounts ADD COLUMN received_at TEXT;
--> statement-breakpoint
-- One-time collect-login links: the team makes one for one customer and one site; the customer types the login on /collect-login and it
-- is sealed straight into the vault. Only the SHA-256 of the token is kept (the token is shown once, in the link). A link lasts 48 hours
-- and works once (used_at); making a new link for the same customer and site cancels the open one (revoked_at).
CREATE TABLE applydesk_collect_links (
  id TEXT PRIMARY KEY NOT NULL,
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  site TEXT NOT NULL CHECK (site IN ('linkedin', 'indeed', 'glassdoor', 'irishjobs', 'jobs-ie', 'other')),
  host TEXT NOT NULL CHECK (length(host) <= 200),
  token_hash TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  revoked_at TEXT,
  account_id TEXT
);
--> statement-breakpoint
CREATE INDEX applydesk_collect_links_candidate ON applydesk_collect_links (candidate_id, site);
