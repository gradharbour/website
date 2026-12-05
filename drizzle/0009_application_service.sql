CREATE TABLE application_permissions (
  candidate_id TEXT PRIMARY KEY REFERENCES candidates(id),
  mode TEXT NOT NULL CHECK (mode IN ('paused','active','withdrawn')),
  revision INTEGER NOT NULL,
  cv_id TEXT NOT NULL,
  profile_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE application_permission_events (
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  revision INTEGER NOT NULL,
  mode TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  PRIMARY KEY (candidate_id, revision)
);
--> statement-breakpoint
CREATE TABLE delegated_work (
  id TEXT PRIMARY KEY,
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  vacancy_key TEXT NOT NULL,
  vacancy_json TEXT NOT NULL,
  state TEXT NOT NULL,
  reason TEXT NOT NULL,
  permission_revision INTEGER NOT NULL,
  next_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  cv_id TEXT,
  cv_hash TEXT,
  cover_text TEXT,
  confirmation TEXT,
  action_url TEXT,
  UNIQUE (candidate_id, vacancy_key)
);
--> statement-breakpoint
CREATE INDEX delegated_work_state ON delegated_work(state, next_at);
--> statement-breakpoint
CREATE TABLE service_mail (
  id TEXT PRIMARY KEY,
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  kind TEXT NOT NULL,
  work_id TEXT,
  next_at TEXT NOT NULL,
  sent_at TEXT,
  attempts INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE INDEX service_mail_pending ON service_mail(sent_at, next_at);
--> statement-breakpoint
CREATE TABLE service_control (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE service_deletion_requests (
  candidate_id TEXT PRIMARY KEY REFERENCES candidates(id),
  requested_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE service_file_deletions (
  file_id TEXT PRIMARY KEY NOT NULL,
  requested_at TEXT NOT NULL
);
