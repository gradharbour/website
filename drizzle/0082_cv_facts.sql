-- A CV that says something else about the jobs than the confirmed facts goes to nobody (docs/APPLYJET.md, "The facts and the CVs that wait").
-- Only an addition, so the Worker that is live while this runs keeps working (docs/DATA-MODEL.md).

-- What it says and the facts do not, in one sentence for the team. Empty: nothing, or nobody can compare it, because its words are not kept.
ALTER TABLE application_cv_versions ADD COLUMN facts_wrong TEXT CHECK (facts_wrong IS NULL OR length(facts_wrong) <= 300);
