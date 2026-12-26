-- The rules that the writer of a CV follows, as the team writes them (Operations > Control > Writer's rules; server/writer-rules.mjs). One row for
-- each text that was ever changed: the draft of an admin beside the text an owner published. No row, or an empty text: the standard counts, which
-- stands in the tool's own files (applyjet/gradharbour/rules/writer/). Only additions, and no rows are inserted here (docs/DATA-MODEL.md).
CREATE TABLE writer_rules (
  kind TEXT PRIMARY KEY NOT NULL CHECK (kind IN ('advert', 'cv', 'letter', 'words')),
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
-- What counted when: every text that was published, taken back or replaced by the standard (then text is empty), with who, when and what changed.
-- A CV keeps the number (ats_detail_json of application_cv_versions).
CREATE TABLE writer_rules_versions (
  kind TEXT NOT NULL,
  number INTEGER NOT NULL CHECK (number >= 1),
  action TEXT NOT NULL CHECK (action IN ('publish', 'again', 'standard')),
  text TEXT CHECK (text IS NULL OR length(text) BETWEEN 1 AND 8000),
  note TEXT NOT NULL CHECK (length(note) BETWEEN 1 AND 200),
  actor TEXT NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (kind, number)
);
--> statement-breakpoint
-- What Scrape Studio said about a job that we do not know yet: names and short values, at most 2 KB (server/scrape-studio.mjs, docs/SCRAPE-STUDIO.md).
ALTER TABLE job_finds ADD COLUMN more_json TEXT CHECK (more_json IS NULL OR (length(more_json) <= 2048 AND json_valid(more_json)));
