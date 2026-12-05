-- Agent link: Apply Desk agents (Claude Code on a team machine) sync each person's matches, tailored CVs,
-- applications and outcomes with operations, under the same rules as the staff routes (server/agents.mjs).
--
-- One person, one email. Two candidate rows can never share an email (case-insensitive). A second sign-in
-- method for the same verified email resolves to the existing person (canonicalUser in agents.mjs), so one
-- person's data never splits across two ids. Before applying in production this must return no rows:
--   SELECT lower(email), COUNT(*) FROM candidates GROUP BY 1 HAVING COUNT(*) > 1;
-- Merge any pair by hand first (docs/AGENT-LINK.md). Old code is unaffected by the index.
CREATE UNIQUE INDEX candidates_email_unique ON candidates(email COLLATE NOCASE);
--> statement-breakpoint
-- Exact file of each tailored CV, so an application can prove it used the CV the person approved.
ALTER TABLE application_cv_versions ADD COLUMN sha256 TEXT CHECK (sha256 IS NULL OR (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'));
--> statement-breakpoint
-- One key per agent, created by the owner in Operations > Team. Only the SHA-256 of the key is stored.
CREATE TABLE agent_keys (
  name TEXT PRIMARY KEY NOT NULL CHECK (length(name) BETWEEN 2 AND 40 AND name NOT GLOB '*[^a-z0-9-]*'),
  key_hash TEXT NOT NULL UNIQUE CHECK (length(key_hash) = 64),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  last_seen_at TEXT
);
--> statement-breakpoint
-- Work locks: one agent per person per step at a time, so agents never do the same person's same step twice.
CREATE TABLE agent_leases (
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  stage TEXT NOT NULL CHECK (stage IN ('find', 'tailor', 'apply', 'track')),
  agent TEXT NOT NULL REFERENCES agent_keys(name),
  acquired_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  PRIMARY KEY (candidate_id, stage)
);
--> statement-breakpoint
-- Sync ledger: every record an agent sends carries a 32-hex key. A repeated key returns the first result and
-- changes nothing, so a retried or re-run sync can never create a second match, CV or application.
CREATE TABLE agent_records (
  key TEXT PRIMARY KEY NOT NULL CHECK (length(key) = 32 AND key NOT GLOB '*[^0-9a-f]*'),
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  kind TEXT NOT NULL CHECK (kind IN ('match', 'cv', 'application', 'status')),
  agent TEXT NOT NULL,
  result_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX agent_records_candidate ON agent_records(candidate_id, created_at);
--> statement-breakpoint
CREATE INDEX agent_records_agent ON agent_records(agent, created_at);
