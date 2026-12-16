-- Alerts, scheduled job runs, server error counts and the file backup ledger (server/ops-alerts.mjs, server/backup.mjs,
-- docs/OPERATIONS.md "Alerts, backups and retention"). No personal data: titles and details name problems and counts only,
-- routes have their ids taken out, and backup keys are storage keys. Adds tables and indexes only.
CREATE TABLE ops_alerts (
  key TEXT PRIMARY KEY NOT NULL CHECK (length(key) <= 120),
  level TEXT NOT NULL CHECK (level IN ('red', 'amber')),
  title TEXT NOT NULL CHECK (length(title) <= 200),
  detail TEXT NOT NULL DEFAULT '' CHECK (length(detail) <= 1000),
  first_at TEXT NOT NULL,
  last_at TEXT NOT NULL,
  emailed_at TEXT,
  resolved_at TEXT
);
--> statement-breakpoint
CREATE INDEX ops_alerts_open ON ops_alerts (resolved_at, last_at);
--> statement-breakpoint
CREATE TABLE ops_runs (
  id TEXT PRIMARY KEY NOT NULL,
  job TEXT NOT NULL CHECK (length(job) <= 60),
  status TEXT NOT NULL CHECK (status IN ('ok', 'failed', 'skipped')),
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '' CHECK (length(detail) <= 2000)
);
--> statement-breakpoint
CREATE INDEX ops_runs_job ON ops_runs (job, started_at);
--> statement-breakpoint
CREATE TABLE ops_error_counts (
  day TEXT NOT NULL,
  route TEXT NOT NULL CHECK (length(route) <= 120),
  total INTEGER NOT NULL DEFAULT 0 CHECK (total >= 0),
  last_at TEXT NOT NULL,
  last_request_id TEXT CHECK (last_request_id IS NULL OR length(last_request_id) <= 80),
  PRIMARY KEY (day, route)
);
--> statement-breakpoint
CREATE TABLE ops_backup_files (
  key TEXT PRIMARY KEY NOT NULL CHECK (length(key) <= 1024),
  etag TEXT NOT NULL CHECK (length(etag) <= 200),
  size INTEGER NOT NULL DEFAULT 0 CHECK (size >= 0),
  copied_at TEXT NOT NULL,
  gone_at TEXT
);
