ALTER TABLE application_cv_versions ADD COLUMN ats_score INTEGER CHECK (ats_score IS NULL OR ats_score BETWEEN 0 AND 100);
--> statement-breakpoint
ALTER TABLE application_cv_versions ADD COLUMN ats_missing_json TEXT;
--> statement-breakpoint
ALTER TABLE candidate_search_preferences ADD COLUMN permission_type TEXT NOT NULL DEFAULT '' CHECK (length(permission_type) <= 40);
--> statement-breakpoint
ALTER TABLE candidate_search_preferences ADD COLUMN permission_end TEXT CHECK (permission_end IS NULL OR permission_end GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]');
--> statement-breakpoint
CREATE TABLE service_deliverables (
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  service TEXT NOT NULL CHECK (service IN ('cv', 'linkedin', 'cover-letter', 'interview')),
  status TEXT NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started', 'in_progress', 'delivered')),
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
  file_url TEXT CHECK (file_url IS NULL OR length(file_url) <= 500),
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (candidate_id, service)
);
--> statement-breakpoint
ALTER TABLE intro_calls ADD COLUMN kind TEXT NOT NULL DEFAULT 'intro' CHECK (kind IN ('intro', 'session'));
--> statement-breakpoint
ALTER TABLE intro_calls ADD COLUMN candidate_id TEXT REFERENCES candidates(id) ON DELETE CASCADE;
--> statement-breakpoint
CREATE INDEX intro_calls_candidate ON intro_calls(candidate_id, starts_at);
