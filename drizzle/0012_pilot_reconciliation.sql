CREATE TABLE vacancy_send_claims (
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  identity_key TEXT NOT NULL,
  work_id TEXT NOT NULL REFERENCES delegated_work(id) ON DELETE CASCADE,
  PRIMARY KEY(candidate_id, identity_key)
);
--> statement-breakpoint
CREATE INDEX vacancy_send_claims_work ON vacancy_send_claims(work_id);
--> statement-breakpoint
ALTER TABLE job_mail_events ADD COLUMN source_thread TEXT;
--> statement-breakpoint
ALTER TABLE availability_replies ADD COLUMN source_thread TEXT;
--> statement-breakpoint
ALTER TABLE delegated_work ADD COLUMN provider_recruiter TEXT;

--> statement-breakpoint
ALTER TABLE delegated_work ADD COLUMN reply_next_at TEXT;
--> statement-breakpoint
CREATE TABLE recruiter_message_claims (
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  message_id TEXT NOT NULL,
  work_id TEXT NOT NULL REFERENCES delegated_work(id) ON DELETE CASCADE,
  PRIMARY KEY(candidate_id, message_id)
);

--> statement-breakpoint
CREATE TABLE pilot_notice_deliveries (
  id TEXT PRIMARY KEY,
  mail_id TEXT NOT NULL REFERENCES service_mail(id) ON DELETE CASCADE,
  recipient TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  lease TEXT,
  lease_until TEXT,
  sent_at TEXT
);
--> statement-breakpoint
CREATE INDEX pilot_notice_deliveries_pending ON pilot_notice_deliveries(sent_at,lease_until,created_at);
