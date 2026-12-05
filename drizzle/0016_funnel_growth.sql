ALTER TABLE funnel_leads ADD COLUMN source TEXT NOT NULL DEFAULT 'fit-check' CHECK (source IN ('fit-check', 'cv-check'));
--> statement-breakpoint
ALTER TABLE funnel_leads ADD COLUMN cv_score INTEGER CHECK (cv_score IS NULL OR cv_score BETWEEN 0 AND 100);
--> statement-breakpoint
ALTER TABLE funnel_leads ADD COLUMN quote_sent_at TEXT;
--> statement-breakpoint
CREATE TABLE funnel_events (
  day TEXT NOT NULL CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  event TEXT NOT NULL CHECK (event IN ('quiz_start', 'quiz_complete', 'cv_check', 'book_view')),
  total INTEGER NOT NULL DEFAULT 0 CHECK (total >= 0),
  PRIMARY KEY (day, event)
);
