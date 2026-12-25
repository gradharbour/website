-- The two addresses of a customer beside the one of their account (server/job-inbox.mjs). jobs_email: made new only for applying, on the CV and
-- in forms, and read by the team. personal_email: gets a copy of the weekly and monthly report and nothing else, once it is proved.
CREATE TABLE customer_addresses (
  candidate_id TEXT PRIMARY KEY NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  jobs_email TEXT COLLATE NOCASE CHECK (jobs_email IS NULL OR length(jobs_email) <= 254),
  jobs_at TEXT,
  jobs_by TEXT,
  personal_email TEXT COLLATE NOCASE CHECK (personal_email IS NULL OR length(personal_email) <= 254),
  personal_at TEXT,
  personal_by TEXT,
  personal_proven_at TEXT,
  -- The link that proves the address: only its hash, good until the day beside it and once.
  proof_hash TEXT,
  proof_until TEXT,
  proof_sent_at TEXT
);
--> statement-breakpoint
CREATE UNIQUE INDEX customer_addresses_jobs ON customer_addresses (jobs_email) WHERE jobs_email IS NOT NULL;
--> statement-breakpoint
-- The secret address a job mailbox forwards to, and the helper that runs inside that mailbox. One row for each customer.
CREATE TABLE job_inboxes (
  candidate_id TEXT PRIMARY KEY NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  -- jobs+<secret>@gradharbour.com: the hash finds the customer, the sealed text is for showing it to an owner or admin.
  secret_hash TEXT UNIQUE,
  secret_enc TEXT,
  key_version INTEGER,
  made_at TEXT,
  made_by TEXT,
  -- Another mailbox than Gmail: the address the mail came from, first as a question for the team, then as the answer of a person.
  asked_from TEXT CHECK (asked_from IS NULL OR length(asked_from) <= 254),
  asked_at TEXT,
  proven_from TEXT CHECK (proven_from IS NULL OR length(proven_from) <= 254),
  proven_at TEXT,
  -- The last mail, whichever way it came, and how many were only counted and not kept.
  heard_at TEXT,
  mails INTEGER NOT NULL DEFAULT 0,
  others INTEGER NOT NULL DEFAULT 0,
  -- Gmail's question whether it may forward: its code and link, sealed, for a day.
  confirm_enc TEXT CHECK (confirm_enc IS NULL OR length(confirm_enc) <= 4000),
  confirm_version INTEGER,
  confirm_until TEXT,
  -- The helper: a code good once and for 30 minutes, then a key of its own. Only the hashes.
  helper_code_hash TEXT,
  helper_code_until TEXT,
  helper_key_hash TEXT UNIQUE,
  helper_address TEXT CHECK (helper_address IS NULL OR length(helper_address) <= 254),
  helper_version TEXT CHECK (helper_version IS NULL OR length(helper_version) <= 20),
  helper_since TEXT,
  helper_heard_at TEXT
);
--> statement-breakpoint
-- The Message-IDs of the last days, hashed with the customer, so that the helper brings only what never reached us. Older ones go every night.
CREATE TABLE job_inbox_ids (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 32),
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  heard_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX job_inbox_ids_customer ON job_inbox_ids (candidate_id, heard_at);
