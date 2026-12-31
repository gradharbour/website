-- Passwords for career pages (docs/PASSWORDS.md): what the founder decided for each customer, and how every saved log-in is doing.
-- Only additions, so the Worker that is live while this runs keeps working (docs/DATA-MODEL.md).

-- One row for each customer somebody decided something for. No row: nothing is switched on and no password is chosen.
CREATE TABLE customer_vaults (
  candidate_id TEXT PRIMARY KEY NOT NULL REFERENCES candidates(id),
  -- Goes up by 1 at every save. Who saves names the one they saw.
  version INTEGER NOT NULL DEFAULT 1,
  -- An owner switched it on: the ApplyJet window signs in and makes accounts on career pages by itself.
  signs_in INTEGER NOT NULL DEFAULT 0 CHECK (signs_in IN (0, 1)),
  signs_in_by TEXT,
  signs_in_at TEXT,
  -- An owner allowed it: when the window makes an account, it also accepts the terms of that career page.
  accepts_terms INTEGER NOT NULL DEFAULT 0 CHECK (accepts_terms IN (0, 1)),
  accepts_terms_by TEXT,
  accepts_terms_at TEXT,
  -- The password of a new account: the same one everywhere, which is sealed here, or a strong one of its own for each site.
  new_password TEXT NOT NULL DEFAULT 'same' CHECK (new_password IN ('same', 'own')),
  secret_enc TEXT,
  key_version INTEGER,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK ((secret_enc IS NULL) = (key_version IS NULL))
);
--> statement-breakpoint
-- When the window made this account itself. Empty: a person saved it.
ALTER TABLE applydesk_portal_accounts ADD COLUMN made_at TEXT;
--> statement-breakpoint
-- When the window signed in with it last.
ALTER TABLE applydesk_portal_accounts ADD COLUMN used_at TEXT;
--> statement-breakpoint
-- How often the site refused the password in a row. After two nobody tries it again before a person has looked.
ALTER TABLE applydesk_portal_accounts ADD COLUMN refused INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
-- The password went out for a new account and the site has not said yes: 1 the first time, 2 when it went out again. 0: nothing is open.
ALTER TABLE applydesk_portal_accounts ADD COLUMN making INTEGER NOT NULL DEFAULT 0 CHECK (making IN (0, 1, 2));
--> statement-breakpoint
-- The page where the log-in belongs, to open the site again.
ALTER TABLE applydesk_portal_accounts ADD COLUMN page TEXT CHECK (page IS NULL OR length(page) <= 500);
--> statement-breakpoint
-- Who looked at which password within the last hour: one person looks at 20 of them, not more. The list of words stands the same in server/applydesk-vault.mjs, else SQLite reads the whole diary.
CREATE INDEX staff_activity_viewed ON staff_activity (actor_email, occurred_at) WHERE action IN ('Portal password viewed', 'Gmail password viewed', 'LinkedIn password viewed', 'Indeed password viewed', 'Glassdoor password viewed', 'IrishJobs password viewed', 'Jobs.ie password viewed', 'Portal password limit reached');
