-- Apply Desk detail (docs/AGENT-LINK.md): which CV each application used and how it scored, the fit behind each
-- match (team only), cover letters, jobs that closed before anyone applied, and LinkedIn optimisation scores.
-- Adds columns and one table only. Rows written before this migration keep NULL in every new column.
--
-- Which score a tailored CV carries: 'ats-hound' (Apply Desk, the ATS Hound keyword score out of 100) or
-- 'requirements' (the application engine, the share of the employer's listed requirements found in the CV).
ALTER TABLE application_cv_versions ADD COLUMN ats_kind TEXT CHECK (ats_kind IS NULL OR ats_kind IN ('ats-hound', 'requirements'));
--> statement-breakpoint
-- The ATS Hound breakdown sent with the CV: technical, abilities and other keyword shares, title, degree, the resume
-- audit score, pages and the humanise check. The missing keywords go in ats_missing_json, as the engine's do.
ALTER TABLE application_cv_versions ADD COLUMN ats_detail_json TEXT CHECK (ats_detail_json IS NULL OR length(ats_detail_json) <= 4000);
--> statement-breakpoint
-- Apply Desk's fit score, verdict and flags for the job. Shown to the team only, never to the customer.
ALTER TABLE matches ADD COLUMN fit_json TEXT CHECK (fit_json IS NULL OR length(fit_json) <= 2000);
--> statement-breakpoint
-- The job closed (or was taken down) before anyone applied. A closed match cannot be approved, tailored or applied to.
ALTER TABLE matches ADD COLUMN closed_at TEXT;
--> statement-breakpoint
ALTER TABLE matches ADD COLUMN closed_reason TEXT CHECK (closed_reason IS NULL OR length(closed_reason) <= 200);
--> statement-breakpoint
-- 1 when a cover letter went with the application, 0 when none did, NULL when not recorded.
ALTER TABLE applications ADD COLUMN cover_letter INTEGER CHECK (cover_letter IS NULL OR cover_letter IN (0, 1));
--> statement-breakpoint
-- Scores for a deliverable, such as the LinkedIn profile score out of 100 before and after the rewrite, and the
-- score of each part of the rubric.
ALTER TABLE service_deliverables ADD COLUMN score INTEGER CHECK (score IS NULL OR score BETWEEN 0 AND 100);
--> statement-breakpoint
ALTER TABLE service_deliverables ADD COLUMN score_before INTEGER CHECK (score_before IS NULL OR score_before BETWEEN 0 AND 100);
--> statement-breakpoint
ALTER TABLE service_deliverables ADD COLUMN detail_json TEXT CHECK (detail_json IS NULL OR length(detail_json) <= 4000);
--> statement-breakpoint
-- Sync ledger for the record kinds added here. agent_records keeps match, cv, application and status; its kind list
-- cannot change, so close and deliverable records go here. A key is used once across both tables.
CREATE TABLE agent_records_extra (
  key TEXT PRIMARY KEY NOT NULL CHECK (length(key) = 32 AND key NOT GLOB '*[^0-9a-f]*'),
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  kind TEXT NOT NULL CHECK (kind IN ('close', 'deliverable')),
  agent TEXT NOT NULL,
  result_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX agent_records_extra_candidate ON agent_records_extra(candidate_id, created_at);
--> statement-breakpoint
CREATE INDEX agent_records_extra_agent ON agent_records_extra(agent, created_at);
