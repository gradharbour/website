-- A question of an employer's form says what its list does not know (docs/AUTO-APPLY.md, step 3): whoever answers does not write the same again.
-- Only an addition, so the Worker that is live while this runs keeps working (docs/DATA-MODEL.md).

-- What was typed into the list of the page and is not in it, such as a town. Empty: nothing was, or it is no list that somebody types into.
ALTER TABLE form_questions ADD COLUMN missed TEXT CHECK (missed IS NULL OR length(missed) <= 80);
