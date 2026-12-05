CREATE TABLE job_mailboxes (
  candidate_id TEXT PRIMARY KEY REFERENCES candidates(id),
  address TEXT NOT NULL UNIQUE COLLATE NOCASE,
  encrypted_token TEXT NOT NULL,
  connected_at TEXT NOT NULL,
  disconnected_at TEXT
);
--> statement-breakpoint
CREATE TABLE job_mailbox_states (
  state_hash TEXT PRIMARY KEY,
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  verifier TEXT NOT NULL,
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE job_feedback (
  work_id TEXT PRIMARY KEY REFERENCES delegated_work(id) ON DELETE CASCADE,
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  value TEXT NOT NULL CHECK (value IN ('useful','irrelevant','already_applied')),
  at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE job_mail_events (
  work_id TEXT NOT NULL REFERENCES delegated_work(id) ON DELETE CASCADE,
  provider_id TEXT NOT NULL,
  category TEXT NOT NULL,
  received_at TEXT NOT NULL,
  subject TEXT NOT NULL,
  PRIMARY KEY(work_id,provider_id)
);
--> statement-breakpoint
ALTER TABLE delegated_work ADD COLUMN delivery_method TEXT;
--> statement-breakpoint
ALTER TABLE delegated_work ADD COLUMN delivery_thread TEXT;
--> statement-breakpoint
ALTER TABLE delegated_work ADD COLUMN delivery_address TEXT;
--> statement-breakpoint
ALTER TABLE service_mail ADD COLUMN payload_json TEXT;
--> statement-breakpoint
ALTER TABLE public_enquiries ADD COLUMN replied_by TEXT;
--> statement-breakpoint
ALTER TABLE public_enquiries ADD COLUMN replied_at TEXT;
--> statement-breakpoint
ALTER TABLE delegated_work ADD COLUMN delivery_day TEXT;
--> statement-breakpoint
ALTER TABLE booking_mail ADD COLUMN enquiry_kind TEXT NOT NULL DEFAULT 'session';
--> statement-breakpoint
ALTER TABLE booking_mail ADD COLUMN thread_id TEXT;
