-- A person's LinkedIn profile link, saved by the person (Profile) or the team (Operations, Apply Desk). One row per person.
CREATE TABLE candidate_links (
  candidate_id TEXT PRIMARY KEY NOT NULL REFERENCES candidates(id),
  linkedin_url TEXT CHECK (linkedin_url IS NULL OR length(linkedin_url) <= 300),
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL
);
--> statement-breakpoint
-- Employer updates about an application, such as an email confirming receipt, inviting to an interview or saying no.
-- An Apply Desk agent reads them in the person's job-search mailbox (record kind "email"), or the team records them.
-- A stage change is sent apart as a status, so the stage history stays in application_status_events.
CREATE TABLE application_updates (
  id TEXT PRIMARY KEY NOT NULL,
  application_id TEXT NOT NULL REFERENCES applications(id),
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  source TEXT NOT NULL CHECK (source IN ('email', 'team')),
  category TEXT NOT NULL CHECK (category IN ('received', 'assessment', 'interview', 'offer', 'rejection', 'info')),
  sender TEXT CHECK (sender IS NULL OR length(sender) <= 200),
  subject TEXT CHECK (subject IS NULL OR length(subject) <= 200),
  received_at TEXT NOT NULL,
  record_key TEXT UNIQUE CHECK (record_key IS NULL OR (length(record_key) = 32 AND record_key NOT GLOB '*[^0-9a-f]*')),
  added_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX application_updates_application ON application_updates(application_id, received_at);
--> statement-breakpoint
CREATE INDEX application_updates_candidate ON application_updates(candidate_id, received_at);
--> statement-breakpoint
-- Weekly updates go out through the company Gmail bridge (docs/CRM.md) when no other sender is set up. The bridge's job
-- id for the row (kept across tries), its current lease and the last error it reported.
ALTER TABLE service_mail ADD COLUMN bridge_job TEXT;
--> statement-breakpoint
ALTER TABLE service_mail ADD COLUMN bridge_lease TEXT;
--> statement-breakpoint
ALTER TABLE service_mail ADD COLUMN bridge_until TEXT;
--> statement-breakpoint
ALTER TABLE service_mail ADD COLUMN bridge_error TEXT;
--> statement-breakpoint
CREATE UNIQUE INDEX service_mail_bridge_job ON service_mail(bridge_job) WHERE bridge_job IS NOT NULL;
