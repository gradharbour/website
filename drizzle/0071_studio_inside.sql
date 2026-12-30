-- Scrape Studio runs inside GradHarbour (server/studio-run.mjs, docs/SCRAPE-STUDIO.md). These are the employers it reads: one public job list a row.
-- Nothing about a customer. A row is never deleted: "off" means it is not read. Only additions, and no rows are inserted here (studio-list.mjs has the list
-- it starts with; the server puts it in).
CREATE TABLE scrape_sources (
  board TEXT PRIMARY KEY NOT NULL CHECK (length(board) BETWEEN 3 AND 200),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  site TEXT CHECK (site IS NULL OR length(site) <= 253),
  agency INTEGER NOT NULL DEFAULT 0 CHECK (agency IN (0, 1)),
  chosen INTEGER NOT NULL DEFAULT 0 CHECK (chosen IN (0, 1)),
  state TEXT NOT NULL DEFAULT 'on' CHECK (state IN ('on', 'off')),
  added_by TEXT,
  added_at TEXT NOT NULL,
  changed_by TEXT,
  read_at TEXT,
  tried_at TEXT,
  jobs INTEGER CHECK (jobs IS NULL OR jobs >= 0),
  problem TEXT CHECK (problem IS NULL OR length(problem) <= 200),
  misses INTEGER NOT NULL DEFAULT 0 CHECK (misses >= 0),
  blank INTEGER NOT NULL DEFAULT 0 CHECK (blank >= 0)
);
--> statement-breakpoint
CREATE INDEX scrape_sources_state_idx ON scrape_sources (state, chosen, jobs);
--> statement-breakpoint
-- The jobs of one board, for what is new on it and what is gone: job_finds.studio_id is "<board>:<number of the job there>".
CREATE INDEX job_finds_studio_idx ON job_finds (studio_id);
--> statement-breakpoint
-- The jobs a request found, by their numbers in job_finds, so that the team can open exactly these.
ALTER TABLE scrape_requests ADD COLUMN jobs_json TEXT CHECK (jobs_json IS NULL OR (length(jobs_json) <= 20000 AND json_valid(jobs_json)));
