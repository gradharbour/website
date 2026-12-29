-- More prompts that the team can change (Operations > Control > CV and prompts; server/writer-rules.mjs). They stand beside writer_rules (0057), whose list
-- of kinds is closed: here a new kind needs no migration, the server knows which there are. The first is 'form', how questions in employers' forms are answered.
-- The columns are those of writer_rules and writer_rules_versions. Only additions, and no rows are inserted here (docs/DATA-MODEL.md).
CREATE TABLE writer_texts (
  kind TEXT PRIMARY KEY NOT NULL CHECK (length(kind) BETWEEN 1 AND 20),
  text TEXT CHECK (text IS NULL OR length(text) BETWEEN 1 AND 8000),
  number INTEGER NOT NULL DEFAULT 0 CHECK (number >= 0),
  draft TEXT CHECK (draft IS NULL OR length(draft) BETWEEN 1 AND 8000),
  draft_by TEXT,
  draft_at TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE writer_texts_versions (
  kind TEXT NOT NULL,
  number INTEGER NOT NULL CHECK (number >= 1),
  action TEXT NOT NULL CHECK (action IN ('publish', 'again', 'standard')),
  text TEXT CHECK (text IS NULL OR length(text) BETWEEN 1 AND 8000),
  note TEXT NOT NULL CHECK (length(note) BETWEEN 1 AND 200),
  actor TEXT NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (kind, number)
);
