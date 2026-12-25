-- What an employer's email said, and what followed from it (server/employer-mail.mjs). One row for each email about an application, never the
-- email itself: who sent it, its subject and day, and the one or two sentences that decided. For the team only.
CREATE TABLE employer_mails (
  -- The customer and the Message-ID, hashed: the same email in two threads is one row.
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 32),
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  -- Gmail's number of the email.
  message_id TEXT NOT NULL CHECK (length(message_id) BETWEEN 3 AND 200),
  -- The application it is about. Empty while a person has to say which one of choices_json it is.
  application_id TEXT REFERENCES applications(id) ON DELETE CASCADE,
  choices_json TEXT NOT NULL DEFAULT '[]' CHECK (length(choices_json) <= 4000 AND json_valid(choices_json)),
  sender TEXT CHECK (sender IS NULL OR length(sender) <= 200),
  subject TEXT CHECK (subject IS NULL OR length(subject) <= 200),
  received_at TEXT NOT NULL,
  said TEXT NOT NULL DEFAULT '' CHECK (length(said) <= 600),
  -- What the rules call it: offer, rejection, interview, assessment, action, acknowledgement or unclear.
  label TEXT NOT NULL CHECK (length(label) BETWEEN 2 AND 20),
  -- Why a person has to read it, a word of EMPLOYER_MAIL_WHY. Empty when it was clear.
  why TEXT NOT NULL DEFAULT '' CHECK (length(why) <= 20),
  -- ask: a person says what it means. done: something followed from it. undone: a person took that back, and it never happens by itself again.
  state TEXT NOT NULL DEFAULT 'ask' CHECK (state IN ('ask','done','undone')),
  answer TEXT CHECK (answer IS NULL OR answer IN ('no','interview','test','offer','needs','receipt','nothing')),
  -- Another one after each change. Whoever changes the row says which one they saw.
  act TEXT,
  decided_by TEXT,
  decided_at TEXT,
  -- What it made: the update on the application, the task, the interview (as in application_updates.meeting_json) and the last day of a test.
  update_id TEXT,
  task_id TEXT,
  meeting_json TEXT CHECK (meeting_json IS NULL OR (length(meeting_json) <= 2000 AND json_valid(meeting_json))),
  last_day TEXT CHECK (last_day IS NULL OR length(last_day) = 10),
  -- How the role stood before, for taking it back. Empty when the email changed nothing on the role.
  before_json TEXT CHECK (before_json IS NULL OR json_valid(before_json)),
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX employer_mails_customer ON employer_mails (candidate_id, received_at);
--> statement-breakpoint
CREATE INDEX employer_mails_application ON employer_mails (application_id, decided_at);
--> statement-breakpoint
-- The list for the team: what waits for a person first, and the newest of the rest.
CREATE INDEX employer_mails_state ON employer_mails (state, received_at);
