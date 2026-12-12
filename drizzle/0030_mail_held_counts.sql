-- Emails that a daily limit or a failed send held back, counted per Irish day, so Operations can show them next to the
-- message counts (Messages, "not emailed"). crm_daily_counts cannot hold these: its name list is fixed by a CHECK
-- constraint and migrations only add. Names are set in server/crm.mjs (CRM_HELD_MAIL), so a new kind needs no migration.
CREATE TABLE mail_held_counts (
  day TEXT NOT NULL CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  total INTEGER NOT NULL DEFAULT 0 CHECK (total >= 0),
  PRIMARY KEY (day, name)
);
