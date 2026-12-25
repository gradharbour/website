-- Jobs found reach each customer's list, and what the team asks Scrape Studio for in detail (docs/SCRAPE-STUDIO.md). Adds one table,
-- ten columns and three indexes only.
-- Which jobs found suit which customer: suggested to the team, never shown to the customer. A row is a job and a customer once, so what the
-- team skipped or took off does not come back by itself.
CREATE TABLE job_fits (
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  job_id INTEGER NOT NULL REFERENCES job_finds(id) ON DELETE CASCADE,
  score INTEGER NOT NULL CHECK (score BETWEEN 0 AND 100),
  -- Why, in short words ("Title fits", "Level not stated"). For the team only.
  why_json TEXT NOT NULL DEFAULT '[]' CHECK (length(why_json) <= 1000 AND json_valid(why_json)),
  state TEXT NOT NULL DEFAULT 'suggested' CHECK (state IN ('suggested','added','skipped','undone')),
  -- The role it became.
  match_id TEXT,
  -- What was added together, so it can be taken off together.
  batch_id TEXT,
  -- A teammate's email, or "system".
  changed_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (candidate_id, job_id)
) WITHOUT ROWID;
--> statement-breakpoint
CREATE INDEX job_fits_list ON job_fits (candidate_id, state, score);
--> statement-breakpoint
CREATE INDEX job_fits_job ON job_fits (job_id);
--> statement-breakpoint
CREATE INDEX job_fits_batch ON job_fits (batch_id) WHERE batch_id IS NOT NULL;
--> statement-breakpoint
-- What a search asks for, in full (titles, places, levels and so on). Never a customer, and nothing that says it is for one.
ALTER TABLE scrape_requests ADD COLUMN ask_json TEXT CHECK (ask_json IS NULL OR (length(ask_json) <= 4000 AND json_valid(ask_json)));
--> statement-breakpoint
-- A search that comes back by itself: weekdays at 06:30, or at 06:30 and 13:00, Irish time. Empty: once.
ALTER TABLE scrape_requests ADD COLUMN repeat TEXT CHECK (repeat IS NULL OR repeat IN ('morning','twice'));
--> statement-breakpoint
-- When a search that repeats is due again.
ALTER TABLE scrape_requests ADD COLUMN next_at TEXT;
--> statement-breakpoint
ALTER TABLE scrape_requests ADD COLUMN progress_done INTEGER;
--> statement-breakpoint
ALTER TABLE scrape_requests ADD COLUMN progress_total INTEGER;
--> statement-breakpoint
ALTER TABLE scrape_requests ADD COLUMN progress_at TEXT;
--> statement-breakpoint
-- What an advert says about itself. Empty: the advert does not say, or Scrape Studio does not send it yet.
-- intern, graduate, junior, mid, senior, lead or head.
ALTER TABLE job_finds ADD COLUMN level TEXT;
--> statement-breakpoint
-- The languages it asks for, as codes ("de nl": one of them is enough; "xx" is another language it does not name).
ALTER TABLE job_finds ADD COLUMN needs_language TEXT;
--> statement-breakpoint
-- The language it is written in, as codes ("en").
ALTER TABLE job_finds ADD COLUMN written_in TEXT;
--> statement-breakpoint
-- What it says about sponsoring a work permit. Empty is not a refusal.
ALTER TABLE job_finds ADD COLUMN visa TEXT CHECK (visa IS NULL OR visa IN ('offers','refuses'));
