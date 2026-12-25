-- Every teammate's computer can work for the customers. A key of such a computer belongs to a person. Only additions, and every new column may
-- be empty or has a default, so the Worker that is live while this runs keeps working (docs/DATA-MODEL.md, docs/COMPUTERS.md).

-- The log-in email of the teammate whose computer it is. Empty: a key of the team itself (Scrape Studio, a routine, keys from before).
ALTER TABLE agent_keys ADD COLUMN holder TEXT;
--> statement-breakpoint
-- The name on the page.
ALTER TABLE agent_keys ADD COLUMN label TEXT CHECK (label IS NULL OR length(label) <= 40);
--> statement-breakpoint
-- windows or mac, empty for keys from before.
ALTER TABLE agent_keys ADD COLUMN system TEXT;
--> statement-breakpoint
-- auto: by itself. asked: only for an order of the team. paused: nothing.
ALTER TABLE agent_keys ADD COLUMN works TEXT NOT NULL DEFAULT 'auto' CHECK (works IN ('auto', 'asked', 'paused'));
--> statement-breakpoint
-- What stops the computer now: {code, text, until, at}. Empty: nothing.
ALTER TABLE agent_keys ADD COLUMN problem_json TEXT CHECK (problem_json IS NULL OR (length(problem_json) <= 1000 AND json_valid(problem_json)));
--> statement-breakpoint
CREATE INDEX agent_keys_holder ON agent_keys (holder) WHERE holder IS NOT NULL;
--> statement-breakpoint
-- The line that a teammate pastes on a computer: made for this person, good once and for 30 minutes. Neither the line's ticket nor the
-- computer's key is stored, only their SHA-256.
CREATE TABLE agent_invites (
  id TEXT PRIMARY KEY NOT NULL, -- names the request on the page, and opens nothing
  ticket_hash TEXT NOT NULL UNIQUE CHECK (length(ticket_hash) = 64), -- SHA-256 of the ticket in the line
  holder TEXT NOT NULL, -- for whom
  system TEXT NOT NULL CHECK (system IN ('windows', 'mac')), -- which line
  made_at TEXT NOT NULL, -- when
  expires_at TEXT NOT NULL, -- 30 minutes later, or 7 days after it was used while an owner has not decided
  used_at TEXT, -- when a computer used it
  key_hash TEXT CHECK (key_hash IS NULL OR length(key_hash) = 64), -- SHA-256 of the key that the computer made for itself
  label TEXT CHECK (label IS NULL OR length(label) <= 40), -- the computer's own name
  app_version TEXT, -- the version of the program
  name TEXT, -- the name of its key (agent_keys)
  allowed INTEGER CHECK (allowed IS NULL OR allowed IN (0, 1)), -- 1 allowed, 0 refused, empty: nobody has decided
  decided_at TEXT, -- when
  decided_by TEXT -- email of the owner
);
--> statement-breakpoint
CREATE UNIQUE INDEX agent_invites_name ON agent_invites (name) WHERE name IS NOT NULL;
--> statement-breakpoint
CREATE INDEX agent_invites_waiting ON agent_invites (used_at) WHERE used_at IS NOT NULL AND allowed IS NULL;
--> statement-breakpoint
CREATE INDEX agent_invites_holder ON agent_invites (holder, made_at);
