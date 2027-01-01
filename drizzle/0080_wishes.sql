-- Wishes (docs/APPLYJET-APP.md, "Wishes"): what somebody says to the ApplyJet app and no button understands goes to a computer of the team, whose AI answers.
-- Only one new table, so the Worker that is live while this runs keeps working (docs/DATA-MODEL.md).

-- One row for each wish on its way from the website to a computer and back. It lives a minute: it goes when the answer is read, what nobody came back for goes with the
-- next wish, and the rest in the night.
CREATE TABLE app_wishes (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36), -- a random number, so nobody can guess it
  candidate_id TEXT REFERENCES candidates(id) ON DELETE CASCADE, -- whose text it is. Empty: a sentence about the app, which may name several customers
  asked_by TEXT NOT NULL, -- email of the team member who asked. Nobody else gets the answer
  asked_at TEXT NOT NULL, -- when. A minute later nobody waits for it any more
  ask_json TEXT NOT NULL CHECK (length(ask_json) <= 60000 AND json_valid(ask_json)), -- the text and what shall become of it, or the sentence and what the app shows
  taken_by TEXT, -- the computer that has it, empty while it waits for one
  taken_at TEXT, -- since when
  tried_json TEXT NOT NULL DEFAULT '[]' CHECK (length(tried_json) <= 4000 AND json_valid(tried_json)), -- the computers that could not do it. It does not go to them again
  answer_json TEXT CHECK (answer_json IS NULL OR (length(answer_json) <= 40000 AND json_valid(answer_json))) -- the new text or the acts, for the short time until the app reads it
);
--> statement-breakpoint
CREATE INDEX app_wishes_candidate ON app_wishes (candidate_id);
