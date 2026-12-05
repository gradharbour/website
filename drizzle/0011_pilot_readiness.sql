CREATE TABLE onboarding_drafts (
  candidate_id TEXT PRIMARY KEY REFERENCES candidates(id),
  cv_id TEXT NOT NULL,
  profile_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
ALTER TABLE delegated_work ADD COLUMN send_started_at TEXT;
--> statement-breakpoint
ALTER TABLE delegated_work ADD COLUMN sent_at TEXT;
--> statement-breakpoint
ALTER TABLE delegated_work ADD COLUMN confirmed_at TEXT;
--> statement-breakpoint
ALTER TABLE delegated_work ADD COLUMN cover_hash TEXT;
--> statement-breakpoint
ALTER TABLE job_mail_events ADD COLUMN meeting_json TEXT;
--> statement-breakpoint
CREATE INDEX job_mail_events_category_time ON job_mail_events(category,received_at);

--> statement-breakpoint
CREATE TABLE availability_replies (
  id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL REFERENCES delegated_work(id) ON DELETE CASCADE,
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  revision INTEGER NOT NULL,
  address TEXT NOT NULL,
  reply_to TEXT NOT NULL,
  subject TEXT NOT NULL,
  availability TEXT NOT NULL,
  created_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','checking','sent','manual'))
);
--> statement-breakpoint
ALTER TABLE public_enquiries ADD COLUMN customer_name TEXT;
