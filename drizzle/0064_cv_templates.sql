-- Our own looks of a CV (Operations > Control > Writer's rules > CV templates; server/cv-templates.mjs). candidate_id: only for this customer, empty: for everybody.
-- values_json holds a value for each setting of the look (cvTemplateEntries), nothing from a customer's file. Who uses one: "resume.template" in their settings.
CREATE TABLE cv_templates (
  id TEXT PRIMARY KEY NOT NULL CHECK (id GLOB 'own-*' AND length(id) = 40),
  candidate_id TEXT REFERENCES candidates(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  values_json TEXT NOT NULL CHECK (length(values_json) <= 4000 AND json_valid(values_json)),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  archived_at TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX cv_templates_customer ON cv_templates (candidate_id) WHERE candidate_id IS NOT NULL;
--> statement-breakpoint
-- What a CV was made with, written down when it came: who made it, the version of the tool, the name of the template and its values. Empty for an older one. For the team only.
-- The numbers of the writer's rules stand in ats_detail_json (writer), as the tool sends them.
ALTER TABLE application_cv_versions ADD COLUMN made_json TEXT CHECK (made_json IS NULL OR (length(made_json) <= 4000 AND json_valid(made_json)));
