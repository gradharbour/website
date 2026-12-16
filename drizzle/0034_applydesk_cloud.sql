-- Apply Desk cloud browser (Task 20, server/applydesk-cloud.mjs): one row per hosted browser session for a queue role. Adds a table and
-- two indexes only (0032 is live and is not touched). The live-view link, passwords and codes are never stored here; the confirmation
-- screenshot is in the file store under proof_key. A session is closed and wiped after each role or after 15 minutes idle.
-- state: opening, running, paused (a human check: pause_reason), review (form complete, waiting for "Approve and submit"),
-- manual (LinkedIn / Indeed: the person does every click), submitting, done, closed, failed.
CREATE TABLE applydesk_cloud_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  match_id TEXT NOT NULL REFERENCES matches(id),
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  route TEXT,
  context_id TEXT NOT NULL UNIQUE,
  provider_session_id TEXT,
  state TEXT NOT NULL CHECK (state IN ('opening', 'running', 'paused', 'review', 'manual', 'submitting', 'done', 'closed', 'failed')),
  pause_reason TEXT CHECK (pause_reason IS NULL OR pause_reason IN ('captcha', 'sign-in', 'account', 'code', 'unreadable', 'manual')),
  started_by TEXT NOT NULL,
  approved_by TEXT,
  approved_at TEXT,
  proof_key TEXT,
  closed_reason TEXT,
  last_activity_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  closed_at TEXT
);
--> statement-breakpoint
-- One live session per role.
CREATE UNIQUE INDEX applydesk_cloud_live ON applydesk_cloud_sessions (match_id) WHERE state IN ('opening', 'running', 'paused', 'review', 'manual', 'submitting');
--> statement-breakpoint
CREATE INDEX applydesk_cloud_idle ON applydesk_cloud_sessions (last_activity_at) WHERE state IN ('opening', 'running', 'paused', 'review', 'manual', 'submitting');
