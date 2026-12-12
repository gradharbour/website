-- Built-in automations (Operations > Workflow canvas; docs/superpowers/specs/2026-12-10-workflow-canvas-design.md, 5.2-5.7).
-- A rule listens for one event at one step and runs one action: a staff task, an email to the team or a signed webhook.
-- Runs keep ids and plain categories only (never names, emails, messages or CV text) and are cleared after 90 days.
-- Adds tables and indexes only. No rows are inserted here.
CREATE TABLE automation_rules (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) BETWEEN 2 AND 41 AND id NOT GLOB '*[^a-z0-9]*'),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  step TEXT NOT NULL CHECK (length(step) BETWEEN 2 AND 20),
  event TEXT NOT NULL CHECK (length(event) BETWEEN 3 AND 40),
  filter_field TEXT CHECK (filter_field IS NULL OR length(filter_field) BETWEEN 1 AND 40),
  filter_value TEXT CHECK (filter_value IS NULL OR length(filter_value) BETWEEN 1 AND 80),
  action TEXT NOT NULL CHECK (action IN ('task', 'email', 'webhook')),
  config TEXT NOT NULL CHECK (length(config) <= 4000 AND json_valid(config)),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  test INTEGER NOT NULL DEFAULT 1 CHECK (test IN (0, 1)),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX automation_rules_event ON automation_rules (event, enabled);
--> statement-breakpoint
-- One run per rule and event, so an action never runs twice for one event. A deleted customer's runs go with them.
CREATE TABLE automation_runs (
  id TEXT PRIMARY KEY NOT NULL,
  rule_id TEXT NOT NULL,
  event_id TEXT NOT NULL CHECK (length(event_id) BETWEEN 3 AND 200),
  event_json TEXT NOT NULL CHECK (length(event_json) <= 2000 AND json_valid(event_json)),
  candidate_id TEXT REFERENCES candidates(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'ok', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  next_at TEXT NOT NULL,
  lease_until TEXT,
  note TEXT CHECK (note IS NULL OR length(note) <= 300),
  test INTEGER NOT NULL DEFAULT 0 CHECK (test IN (0, 1)),
  created_at TEXT NOT NULL,
  done_at TEXT,
  UNIQUE (rule_id, event_id)
);
--> statement-breakpoint
CREATE INDEX automation_runs_due ON automation_runs (status, next_at);
--> statement-breakpoint
CREATE INDEX automation_runs_rule ON automation_runs (rule_id, created_at);
--> statement-breakpoint
CREATE INDEX automation_runs_candidate ON automation_runs (candidate_id);
--> statement-breakpoint
-- Event cursors (cursor:<event>), each step's last light (light:<step>), key record keys (record:<hex>) and the daily clean-up day.
CREATE TABLE automation_state (
  key TEXT PRIMARY KEY NOT NULL CHECK (length(key) BETWEEN 3 AND 120),
  value TEXT NOT NULL CHECK (length(value) <= 400),
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
-- Keys for outside tools (/api/automation/*). Only the SHA-256 of a key is kept; the key is shown once.
CREATE TABLE automation_keys (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  key_hash TEXT NOT NULL UNIQUE CHECK (length(key_hash) = 64),
  permissions TEXT NOT NULL CHECK (json_valid(permissions)),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_seen_at TEXT,
  revoked_at TEXT
);
