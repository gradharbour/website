CREATE TABLE application_cv_versions (
  id TEXT PRIMARY KEY NOT NULL,
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  match_id TEXT NOT NULL REFERENCES matches(id),
  filename TEXT NOT NULL,
  bytes INTEGER NOT NULL CHECK (bytes > 0 AND bytes <= 5242880),
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX application_cv_match ON application_cv_versions(match_id, created_at, id);
--> statement-breakpoint
ALTER TABLE matches ADD COLUMN review_cv_id TEXT REFERENCES application_cv_versions(id);
--> statement-breakpoint
ALTER TABLE applications ADD COLUMN cv_version_id TEXT REFERENCES application_cv_versions(id);
--> statement-breakpoint
ALTER TABLE applications ADD COLUMN submitted_on TEXT;
--> statement-breakpoint
ALTER TABLE applications ADD COLUMN first_interview_at TEXT;
--> statement-breakpoint
ALTER TABLE applications ADD COLUMN first_offer_at TEXT;

--> statement-breakpoint
ALTER TABLE applications ADD COLUMN follow_up_on TEXT;
--> statement-breakpoint
CREATE TABLE application_status_events (
  id INTEGER PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES applications(id),
  status TEXT NOT NULL CHECK (status IN ('submitted', 'interview', 'offer', 'rejected', 'withdrawn')),
  occurred_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX application_status_events_order ON application_status_events (application_id, id);
--> statement-breakpoint
CREATE TRIGGER application_status_event AFTER UPDATE OF status ON applications
WHEN OLD.status <> NEW.status
BEGIN
  INSERT INTO application_status_events (application_id, status, occurred_at)
    SELECT OLD.id, OLD.status, OLD.updated_at WHERE OLD.status <> 'submitted'
      AND NOT EXISTS (SELECT 1 FROM application_status_events WHERE application_id = OLD.id);
  INSERT INTO application_status_events (application_id, status, occurred_at)
    VALUES (NEW.id, NEW.status, NEW.updated_at);
END;
