-- The Word (.docx) copy of a tailored CV (founder rule, 15 Dec 2026: application forms get the tailored Word CV, not the PDF).
-- Add-only: four nullable columns on application_cv_versions; no existing row or column changes. An agent attaches the copy
-- with POST /api/agent/cv/:id/docx (server/agents.mjs); the file is in the file store under docx_key (candidate-cv-docx/<id>),
-- apart from the PDF. The cloud apply attaches it in place of the PDF (server/applydesk-cloud.mjs); with none it sends the PDF.
ALTER TABLE application_cv_versions ADD COLUMN docx_key TEXT CHECK (docx_key IS NULL OR docx_key = 'candidate-cv-docx/' || id);
--> statement-breakpoint
ALTER TABLE application_cv_versions ADD COLUMN docx_filename TEXT CHECK (docx_filename IS NULL OR length(docx_filename) BETWEEN 1 AND 200);
--> statement-breakpoint
ALTER TABLE application_cv_versions ADD COLUMN docx_bytes INTEGER CHECK (docx_bytes IS NULL OR docx_bytes BETWEEN 1 AND 2097152);
--> statement-breakpoint
ALTER TABLE application_cv_versions ADD COLUMN docx_sha256 TEXT CHECK (docx_sha256 IS NULL OR (length(docx_sha256) = 64 AND docx_sha256 NOT GLOB '*[^0-9a-f]*'));
