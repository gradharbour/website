-- Cover letter text per tailored CV (audit 16 Dec 2026, item 42). The cloud run writes a cover letter for each tailored CV and sends it with
-- POST /api/agent/cv/:id/cover-letter; the apply pack and the cloud browser hand it to the form. Adds one nullable column only.
ALTER TABLE application_cv_versions ADD COLUMN cover_letter_text TEXT CHECK (cover_letter_text IS NULL OR length(cover_letter_text) BETWEEN 1 AND 6000);
