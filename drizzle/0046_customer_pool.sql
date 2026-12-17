-- Customer detail pool (17 Dec 2026). Adds three tables only. One checked set of facts per customer: identity and basics,
-- roles with their bullets, projects, skills, certifications/education/awards, standard application answers and
-- preferences. Imports (the customer's CV, their onboarding form, an old record.md) arrive 'unconfirmed'; only the team
-- confirms or rejects, and reviewed_by / reviewed_at say who and when. Items are never deleted: a wrong one is 'rejected'.
-- data_json holds the kind's own fields (checked in server/customer-pool.mjs and apply-desk/applydesk/pool.py).
CREATE TABLE customer_pool_items (
  id TEXT PRIMARY KEY NOT NULL,
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  kind TEXT NOT NULL CHECK (kind IN ('identity','role','bullet','project','skill','credential','answer','preference')),
  parent_id TEXT REFERENCES customer_pool_items(id),
  label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 200),
  dedupe_key TEXT NOT NULL CHECK (length(dedupe_key) BETWEEN 1 AND 500),
  data_json TEXT NOT NULL CHECK (json_valid(data_json) AND length(data_json) <= 8000),
  sort_order INTEGER NOT NULL DEFAULT 0 CHECK (sort_order BETWEEN 0 AND 99999),
  source TEXT NOT NULL CHECK (source IN ('cv','onboarding','record','staff')),
  evidence TEXT CHECK (evidence IS NULL OR length(evidence) <= 1000),
  status TEXT NOT NULL DEFAULT 'unconfirmed' CHECK (status IN ('confirmed','unconfirmed','rejected')),
  reviewed_by TEXT CHECK (reviewed_by IS NULL OR length(reviewed_by) BETWEEN 1 AND 254),
  reviewed_at TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (status = 'unconfirmed' OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)),
  CHECK ((kind = 'bullet') = (parent_id IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX customer_pool_items_dedupe ON customer_pool_items (candidate_id, dedupe_key);
--> statement-breakpoint
CREATE INDEX customer_pool_items_candidate ON customer_pool_items (candidate_id, kind, sort_order);
--> statement-breakpoint
-- Every add, import, edit, confirm and reject: who, when and what changed. Staff only.
CREATE TABLE customer_pool_events (
  id INTEGER PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES customer_pool_items(id),
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  action TEXT NOT NULL CHECK (action IN ('added','imported','edited','confirmed','rejected')),
  actor TEXT NOT NULL,
  at TEXT NOT NULL,
  details_json TEXT CHECK (details_json IS NULL OR (json_valid(details_json) AND length(details_json) <= 4000))
);
--> statement-breakpoint
CREATE INDEX customer_pool_events_item ON customer_pool_events (item_id, at);
--> statement-breakpoint
-- What the picker chose for one job (sent by the agent from tailor.py prep, with a reason per pick), and the team's
-- project swap for it. Keyed by the job link's comparison key, so it works before and after the match exists.
CREATE TABLE customer_pool_picks (
  id TEXT PRIMARY KEY NOT NULL,
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  url_key TEXT NOT NULL CHECK (length(url_key) BETWEEN 8 AND 2048),
  job_url TEXT NOT NULL CHECK (length(job_url) BETWEEN 8 AND 2048),
  company TEXT CHECK (company IS NULL OR length(company) <= 200),
  role TEXT CHECK (role IS NULL OR length(role) <= 200),
  picks_json TEXT NOT NULL CHECK (json_valid(picks_json) AND length(picks_json) <= 16000),
  picked_by TEXT NOT NULL,
  picked_at TEXT NOT NULL,
  override_json TEXT CHECK (override_json IS NULL OR (json_valid(override_json) AND length(override_json) <= 2000)),
  override_by TEXT,
  override_at TEXT
);
--> statement-breakpoint
CREATE UNIQUE INDEX customer_pool_picks_job ON customer_pool_picks (candidate_id, url_key);
