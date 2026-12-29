-- The forms that are open in the ApplyJet window on a computer of the team, the live look at one of them from a phone, and the phones that get an
-- alert (docs/APPLYJET-WINDOW.md). Only additions, so the Worker that is live while this runs keeps working (docs/DATA-MODEL.md).

-- One row for each form of a computer. Of a real role the names are read from its own records. practice 1: made-up people, gone after a day.
CREATE TABLE window_forms (
  id TEXT PRIMARY KEY NOT NULL,
  agent TEXT NOT NULL,
  -- The computer's own name for it. Of a real role: the id of the role.
  form TEXT NOT NULL CHECK (length(form) BETWEEN 1 AND 120),
  practice INTEGER NOT NULL DEFAULT 0 CHECK (practice IN (0, 1)),
  candidate_id TEXT REFERENCES candidates(id) ON DELETE CASCADE,
  match_id TEXT REFERENCES matches(id) ON DELETE CASCADE,
  person TEXT,
  company TEXT,
  role TEXT,
  state TEXT NOT NULL CHECK (state IN ('queue', 'work', 'ask', 'you', 'ready', 'paused', 'stop', 'sent')),
  reason TEXT,
  note TEXT NOT NULL DEFAULT '',
  -- What a person has to answer: [{ key, question, kind, options, keep }]. Never a password, a code or a number of somebody's papers.
  asks_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(asks_json)),
  -- Answered in Operations and not yet in the form, for practice only: [{ key, answer, keep }]. Of a real role they stand in form_questions.
  answers_json TEXT CHECK (answers_json IS NULL OR json_valid(answers_json)),
  state_at TEXT NOT NULL,
  -- When somebody was alerted about this state. Empty: not yet.
  told_at TEXT,
  seen_at TEXT NOT NULL,
  CHECK (practice = 1 OR (candidate_id IS NOT NULL AND match_id IS NOT NULL AND person IS NULL)),
  UNIQUE (agent, form)
);
--> statement-breakpoint
CREATE INDEX window_forms_seen ON window_forms (seen_at);
--> statement-breakpoint
CREATE INDEX window_forms_match ON window_forms (match_id) WHERE match_id IS NOT NULL;
--> statement-breakpoint
-- Two browsers that want to talk to each other directly leave their addresses here for a moment. Gone as soon as they were read, after a minute at the latest.
CREATE TABLE window_looks (
  id TEXT PRIMARY KEY NOT NULL,
  form_id TEXT NOT NULL REFERENCES window_forms(id) ON DELETE CASCADE,
  asked_by TEXT NOT NULL,
  asked_at TEXT NOT NULL,
  offer TEXT NOT NULL CHECK (length(offer) <= 20000),
  answer TEXT CHECK (answer IS NULL OR length(answer) <= 20000),
  refused TEXT
);
--> statement-breakpoint
CREATE INDEX window_looks_form ON window_looks (form_id);
--> statement-breakpoint
-- A phone, tablet or computer whose owner turned alerts on. The address belongs to Apple, Google, Microsoft or Mozilla; an alert carries no words.
CREATE TABLE push_devices (
  id TEXT PRIMARY KEY NOT NULL,
  email TEXT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE CHECK (length(endpoint) <= 1000),
  label TEXT NOT NULL,
  added_at TEXT NOT NULL,
  worked_at TEXT
);
--> statement-breakpoint
CREATE INDEX push_devices_email ON push_devices (email);
