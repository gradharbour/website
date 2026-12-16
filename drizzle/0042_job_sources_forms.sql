-- Job sources, form answers and decline learning (audit 16 Dec 2026, items 44, 45 and 56). Adds two nullable columns and one table only.
-- matches.source: where the agent found the role (Greenhouse, Workday, Workable, Personio, LinkedIn ...), for results by source.
ALTER TABLE matches ADD COLUMN source TEXT CHECK (source IS NULL OR length(source) BETWEEN 1 AND 40);
--> statement-breakpoint
-- matches.decline_reason: why the team declined the role; the agent ranks similar roles lower.
ALTER TABLE matches ADD COLUMN decline_reason TEXT CHECK (decline_reason IS NULL OR decline_reason IN ('level','field','location','employer','pay','permission','language','other'));
--> statement-breakpoint
-- What the cloud browser typed, picked or ticked in each application form: the audit trail. Never passwords, codes or other secrets.
CREATE TABLE applydesk_form_entries (
  id TEXT PRIMARY KEY NOT NULL,
  session_id TEXT NOT NULL REFERENCES applydesk_cloud_sessions(id),
  match_id TEXT NOT NULL REFERENCES matches(id),
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  step INTEGER NOT NULL DEFAULT 0 CHECK (step BETWEEN 0 AND 19),
  field TEXT NOT NULL CHECK (length(field) BETWEEN 1 AND 200),
  kind TEXT NOT NULL CHECK (kind IN ('text','select','radio','checkbox','checkboxes','file','cover-letter')),
  answer_key TEXT CHECK (answer_key IS NULL OR length(answer_key) BETWEEN 1 AND 40),
  value TEXT NOT NULL CHECK (length(value) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX applydesk_form_entries_match_idx ON applydesk_form_entries (match_id, created_at);
