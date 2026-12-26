-- 1: the server opened every file of this CV when it was kept and found no trace of a program in it (server/file-traces.mjs). 0: not checked, as every
-- CV from before, or one a person uploaded that has one.
ALTER TABLE application_cv_versions ADD COLUMN files_checked INTEGER NOT NULL DEFAULT 0;
