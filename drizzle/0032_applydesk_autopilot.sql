CREATE TABLE applydesk_autopilot (
  candidate_id TEXT PRIMARY KEY NOT NULL REFERENCES candidates(id),
  running INTEGER NOT NULL DEFAULT 0 CHECK (running IN (0, 1)),
  daily_cap INTEGER NOT NULL DEFAULT 8 CHECK (daily_cap BETWEEN 1 AND 20),
  team_decides INTEGER NOT NULL DEFAULT 0 CHECK (team_decides IN (0, 1)),
  team_consent_at TEXT,
  team_consent_by TEXT,
  team_consent_channel TEXT CHECK (team_consent_channel IS NULL OR team_consent_channel IN ('form', 'email', 'call')),
  team_consent_note TEXT CHECK (team_consent_note IS NULL OR length(team_consent_note) <= 500),
  team_confirmed_at TEXT,
  team_confirmed_by TEXT,
  started_at TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE applydesk_queue (
  match_id TEXT PRIMARY KEY NOT NULL REFERENCES matches(id),
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  state TEXT NOT NULL CHECK (state IN ('ready-to-decide', 'ready-to-apply', 'needs-person', 'waiting-customer', 'applied', 'reply', 'closed')),
  reason TEXT CHECK (reason IS NULL OR reason IN ('captcha', 'sign-in', 'account', 'code', 'unreadable')),
  route TEXT,
  decided_by TEXT,
  decided_at TEXT,
  note TEXT CHECK (note IS NULL OR length(note) <= 500),
  taken_by TEXT,
  taken_at TEXT,
  task_id TEXT,
  reminded_at TEXT,
  escalated_at TEXT,
  needs_person_at TEXT,
  state_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX applydesk_queue_state ON applydesk_queue (state, state_at);
--> statement-breakpoint
CREATE INDEX applydesk_queue_needs_person ON applydesk_queue (needs_person_at);
--> statement-breakpoint
-- needs_person_at is when the role last entered Needs a person, whichever code path moved it (the automation event reads it).
CREATE TRIGGER applydesk_queue_needs_person_insert AFTER INSERT ON applydesk_queue WHEN NEW.state = 'needs-person'
BEGIN UPDATE applydesk_queue SET needs_person_at = NEW.state_at WHERE match_id = NEW.match_id; END;
--> statement-breakpoint
CREATE TRIGGER applydesk_queue_needs_person_update AFTER UPDATE OF state ON applydesk_queue WHEN NEW.state = 'needs-person' AND OLD.state <> 'needs-person'
BEGIN UPDATE applydesk_queue SET needs_person_at = NEW.state_at WHERE match_id = NEW.match_id; END;
--> statement-breakpoint
CREATE TABLE applydesk_runs (
  id TEXT PRIMARY KEY NOT NULL,
  candidate_id TEXT NOT NULL,
  agent TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL,
  found INTEGER,
  dropped_json TEXT,
  built INTEGER,
  avg_ats INTEGER,
  errors_json TEXT
);
--> statement-breakpoint
CREATE INDEX applydesk_runs_candidate ON applydesk_runs (candidate_id, finished_at);
--> statement-breakpoint
-- Portal accounts vault (applydesk-vault.mjs): one encrypted portal password per customer and host. secret_enc is AES-GCM
-- (iv.ciphertext, additional data [id, candidate_id, host]); key_version says which vault key sealed it (rotation).
CREATE TABLE applydesk_portal_accounts (
  id TEXT PRIMARY KEY NOT NULL,
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  host TEXT NOT NULL CHECK (length(host) <= 200),
  login_email TEXT NOT NULL,
  secret_enc TEXT NOT NULL,
  key_version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_revealed_at TEXT,
  UNIQUE (candidate_id, host)
);
