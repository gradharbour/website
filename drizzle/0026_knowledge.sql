-- The knowledge library (Operations > Workflow > Knowledge library; docs/superpowers/specs/2026-12-10-workflow-tab-design.md).
-- One row per entry: the editable draft plus the published snapshot readers use. Admins and owners save drafts; only owners
-- publish, archive or roll back. Every publish, archive and rollback adds a kb_versions row. No rows are inserted here.
CREATE TABLE kb_entries (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) BETWEEN 2 AND 60 AND id NOT GLOB '*[^a-z0-9-]*'),
  kind TEXT NOT NULL CHECK (kind IN ('faq', 'fact', 'policy', 'service', 'template')),
  topic TEXT NOT NULL CHECK (length(topic) BETWEEN 1 AND 30),
  service_id TEXT CHECK (service_id IS NULL OR length(service_id) BETWEEN 1 AND 40),
  channel TEXT CHECK (channel IS NULL OR channel IN ('email', 'whatsapp')),
  subject TEXT NOT NULL DEFAULT '' CHECK (length(subject) <= 200),
  surfaces TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(surfaces)),
  bot_mode TEXT NOT NULL DEFAULT 'answer' CHECK (bot_mode IN ('answer', 'handoff')),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  question TEXT NOT NULL DEFAULT '' CHECK (length(question) <= 300),
  answer TEXT NOT NULL DEFAULT '' CHECK (length(answer) <= 4000),
  short TEXT NOT NULL DEFAULT '' CHECK (length(short) <= 400),
  legal_anchor TEXT NOT NULL DEFAULT '' CHECK (length(legal_anchor) <= 120),
  also_on TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(also_on)),
  match TEXT NOT NULL DEFAULT '' CHECK (length(match) <= 400),
  published TEXT CHECK (published IS NULL OR json_valid(published)),
  state TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'published', 'archived')),
  has_changes INTEGER NOT NULL DEFAULT 0 CHECK (has_changes IN (0, 1)),
  sort INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  published_by TEXT,
  published_at TEXT
);
--> statement-breakpoint
CREATE INDEX kb_entries_kind_sort ON kb_entries (kind, sort, id);
--> statement-breakpoint
CREATE TABLE kb_versions (
  entry_id TEXT NOT NULL REFERENCES kb_entries(id),
  version INTEGER NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('publish', 'archive', 'rollback')),
  snapshot TEXT NOT NULL CHECK (json_valid(snapshot)),
  actor TEXT NOT NULL,
  at TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  PRIMARY KEY (entry_id, version, action, at)
);
--> statement-breakpoint
CREATE TABLE kb_meta (
  key TEXT PRIMARY KEY NOT NULL CHECK (key IN ('library', 'facts_ack')),
  value TEXT NOT NULL CHECK (json_valid(value)),
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
