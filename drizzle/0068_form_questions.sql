-- The questions of an employer's form that no saved answer covers, what a person of the team answered, and which of those answers are used
-- again (docs/AUTO-APPLY.md, step 3). Only additions, so the Worker that is live while this runs keeps working (docs/DATA-MODEL.md).

-- One row for each question of a role's form. Open while answered_at is empty. An answered row with keep 1 is a remembered answer: the forms
-- of this customer's other roles use the newest one with the same ask_key. Never a password, a code or a number of somebody's papers.
CREATE TABLE form_questions (
  id TEXT PRIMARY KEY NOT NULL,
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  -- What it is about ("country"), or its own words in small letters ("w:do you hold a forklift licence").
  ask_key TEXT NOT NULL CHECK (length(ask_key) BETWEEN 1 AND 200),
  -- As the form words it.
  question TEXT NOT NULL CHECK (length(question) BETWEEN 1 AND 300),
  kind TEXT NOT NULL CHECK (kind IN ('choice', 'choices', 'tick', 'consent', 'text', 'long', 'number', 'date', 'live')),
  options_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(options_json)),
  -- While it is open: whether the answer may be used for later forms. Answered: whether it is.
  keep INTEGER NOT NULL DEFAULT 0 CHECK (keep IN (0, 1)),
  asked_at TEXT NOT NULL,
  -- Several options stand on lines of their own.
  answer TEXT CHECK (answer IS NULL OR length(answer) BETWEEN 1 AND 4000),
  answered_by TEXT,
  answered_at TEXT,
  CHECK ((answer IS NULL) = (answered_at IS NULL)),
  UNIQUE (match_id, ask_key)
);
--> statement-breakpoint
CREATE INDEX form_questions_customer ON form_questions (candidate_id, ask_key, answered_at);
--> statement-breakpoint
CREATE INDEX form_questions_open ON form_questions (asked_at) WHERE answered_at IS NULL;
--> statement-breakpoint
-- When software typed a code that was emailed to the customer into this session: once, then a person does it. Empty: not yet.
ALTER TABLE applydesk_cloud_sessions ADD COLUMN code_tried_at TEXT;
