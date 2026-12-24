-- The link between Operations and the tool that finds roles and writes CVs: a customer's own settings, what the team asks for, how far
-- a run is, and the facts a CV may use. Only additions, and every new column of an older table may be empty, so the Worker that is live
-- while this runs keeps working (docs/DATA-MODEL.md, docs/AGENT-LINK.md).

-- A customer's own values, only what differs from the values for everybody.
CREATE TABLE engine_settings (
  candidate_id TEXT PRIMARY KEY NOT NULL REFERENCES candidates(id) ON DELETE CASCADE, -- whose values
  settings_json TEXT NOT NULL DEFAULT '{}' CHECK (length(settings_json) <= 8000 AND json_valid(settings_json)), -- flat, for example {"schedule.min_fit":80}
  version INTEGER NOT NULL DEFAULT 1, -- plus one at each change, a save names the version it saw
  updated_by TEXT NOT NULL, -- email of the team member
  updated_at TEXT NOT NULL -- when, in UTC
);
--> statement-breakpoint
-- What the team asks the tool to do for one customer.
CREATE TABLE engine_orders (
  id INTEGER PRIMARY KEY NOT NULL, -- number of the order
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE, -- for whom
  kind TEXT NOT NULL CHECK (length(kind) BETWEEN 2 AND 30), -- run, find, cv, letter or open-check, the list is in server/engine-link.mjs
  match_id TEXT NOT NULL DEFAULT '', -- the role, empty for an order that has none (empty and not NULL, so the unique index works)
  note TEXT CHECK (note IS NULL OR length(note) <= 500), -- what the team wants changed, for the writer
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting','taken','done','failed','cancelled','expired')), -- where it stands
  message TEXT CHECK (message IS NULL OR length(message) <= 300), -- the answer of the tool, or the reason it failed
  run_id TEXT, -- the run that did it
  asked_by TEXT NOT NULL, -- email of the team member
  asked_at TEXT NOT NULL, -- when
  expires_at TEXT NOT NULL, -- 24 hours later, after that nobody takes it
  taken_by TEXT, -- name of the key that took it
  taken_at TEXT, -- when
  lease_until TEXT, -- 15 minutes, each beat makes it longer, a lapsed one goes back to waiting
  tries INTEGER NOT NULL DEFAULT 0, -- how often it was taken, after 3 it fails
  done_at TEXT -- when it ended
);
--> statement-breakpoint
-- One open order for each customer, kind and role: a second press finds the first.
CREATE UNIQUE INDEX engine_orders_open ON engine_orders (candidate_id, kind, match_id) WHERE state IN ('waiting','taken');
--> statement-breakpoint
CREATE INDEX engine_orders_state ON engine_orders (state, id);
--> statement-breakpoint
-- One row for each run, overwritten while it works.
CREATE TABLE engine_runs (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) BETWEEN 8 AND 64), -- made by the tool, the same on every repeat
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE, -- for whom
  agent TEXT NOT NULL, -- name of the key
  order_id INTEGER, -- the order that started it, empty for a run by the clock
  state TEXT NOT NULL DEFAULT 'working' CHECK (state IN ('working','done','failed','stopped')), -- where it stands
  step TEXT NOT NULL DEFAULT '' CHECK (length(step) <= 40), -- find, shortlist, open-check, read, evaluate, write, build, check, letter or push
  done INTEGER NOT NULL DEFAULT 0, -- how many of this step are finished
  total INTEGER, -- of how many, empty when nobody knows yet
  note TEXT CHECK (note IS NULL OR length(note) <= 200), -- the role in hand, for the team
  steps_json TEXT NOT NULL DEFAULT '[]' CHECK (length(steps_json) <= 8000 AND json_valid(steps_json)), -- finished steps with start, seconds and count
  waits_json TEXT NOT NULL DEFAULT '[]' CHECK (length(waits_json) <= 6000 AND json_valid(waits_json)), -- what waits for a person
  settings_rev TEXT CHECK (settings_rev IS NULL OR length(settings_rev) <= 64), -- the version of the settings it works with
  started_at TEXT NOT NULL, -- when it began
  beat_at TEXT NOT NULL, -- last sign of life
  finished_at TEXT -- when it ended
);
--> statement-breakpoint
-- One working run for each customer, whichever key it belongs to.
CREATE UNIQUE INDEX engine_runs_working ON engine_runs (candidate_id) WHERE state = 'working';
--> statement-breakpoint
CREATE INDEX engine_runs_customer ON engine_runs (candidate_id, started_at);
--> statement-breakpoint
CREATE INDEX engine_runs_started ON engine_runs (started_at);
--> statement-breakpoint
-- The facts a CV may use. The tool drafts them, a person confirms them.
CREATE TABLE customer_facts (
  candidate_id TEXT PRIMARY KEY NOT NULL REFERENCES candidates(id) ON DELETE CASCADE, -- whose facts
  draft_text TEXT CHECK (draft_text IS NULL OR length(draft_text) <= 60000), -- newest draft
  draft_cv_id TEXT, -- the own CV of the customer it was made from
  draft_at TEXT, -- when
  confirmed_text TEXT CHECK (confirmed_text IS NULL OR length(confirmed_text) <= 60000), -- the only text a CV may use
  confirmed_cv_id TEXT, -- the own CV it was compared with
  confirmed_by TEXT, -- email of the team member
  confirmed_at TEXT, -- when
  version INTEGER NOT NULL DEFAULT 1, -- plus one at each change
  updated_at TEXT NOT NULL -- when
);
--> statement-breakpoint
-- The run in engine_runs that a report closes, empty for older reports. A report that is sent twice is written once.
ALTER TABLE applydesk_runs ADD COLUMN run_id TEXT;
--> statement-breakpoint
CREATE UNIQUE INDEX applydesk_runs_run ON applydesk_runs (run_id) WHERE run_id IS NOT NULL;
--> statement-breakpoint
-- The run that found the role.
ALTER TABLE matches ADD COLUMN run_id TEXT;
--> statement-breakpoint
CREATE INDEX matches_run ON matches (run_id) WHERE run_id IS NOT NULL;
--> statement-breakpoint
-- Why the role fits or not, for the team only. The score, the verdict and the flags stay in fit_json.
ALTER TABLE matches ADD COLUMN eval_json TEXT CHECK (eval_json IS NULL OR (length(eval_json) <= 4000 AND json_valid(eval_json)));
--> statement-breakpoint
-- The run that wrote the CV.
ALTER TABLE application_cv_versions ADD COLUMN run_id TEXT;
--> statement-breakpoint
-- The order the CV was written for, empty for the daily work. A CV the team asked for does not count against the daily limit.
ALTER TABLE application_cv_versions ADD COLUMN order_id INTEGER;
--> statement-breakpoint
CREATE INDEX application_cv_run ON application_cv_versions (run_id) WHERE run_id IS NOT NULL;
--> statement-breakpoint
-- What a key said in its last beat: the version of the tool, and when it starts again by itself.
ALTER TABLE agent_keys ADD COLUMN app_version TEXT;
--> statement-breakpoint
ALTER TABLE agent_keys ADD COLUMN next_run_at TEXT;
--> statement-breakpoint
-- The customer and the role a task is about.
ALTER TABLE staff_tasks ADD COLUMN candidate_id TEXT;
--> statement-breakpoint
ALTER TABLE staff_tasks ADD COLUMN match_id TEXT;
--> statement-breakpoint
CREATE INDEX staff_tasks_candidate ON staff_tasks (candidate_id) WHERE candidate_id IS NOT NULL;
--> statement-breakpoint
-- The role a customer asks about.
ALTER TABLE support_messages ADD COLUMN match_id TEXT;
--> statement-breakpoint
-- The interview an employer's message announces: start, end, timeZone, format, location, link and deadline as in job_mail_events, and
-- with (whom) and state (confirmed, moved or cancelled).
ALTER TABLE application_updates ADD COLUMN meeting_json TEXT CHECK (meeting_json IS NULL OR (length(meeting_json) <= 2000 AND json_valid(meeting_json)));
--> statement-breakpoint
-- Each customer's roles by state, and the newest change of them.
CREATE INDEX applydesk_queue_customer ON applydesk_queue (candidate_id, state, updated_at);
--> statement-breakpoint
-- The CVs made today, for the list of customers a tool asks for.
CREATE INDEX agent_records_day ON agent_records (kind, created_at, candidate_id);
--> statement-breakpoint
-- The check that runs every few minutes asks what came since the last time, and which roles still wait for a CV or a decision. Without
-- these six it reads each table from end to end.
CREATE INDEX matches_waiting ON matches (created_at) WHERE decision = 'pending' AND withdrawn_at IS NULL AND closed_at IS NULL;
--> statement-breakpoint
CREATE INDEX matches_decided ON matches (decided_at) WHERE decision = 'approved';
--> statement-breakpoint
CREATE INDEX application_cv_created ON application_cv_versions (created_at);
--> statement-breakpoint
CREATE INDEX application_updates_created ON application_updates (created_at);
--> statement-breakpoint
CREATE INDEX support_messages_created ON support_messages (created_at);
--> statement-breakpoint
CREATE INDEX applications_created ON applications (created_at);
--> statement-breakpoint
-- One customer's CVs. The tool reads them with the customer's file, many times a day.
CREATE INDEX application_cv_customer ON application_cv_versions (candidate_id);
