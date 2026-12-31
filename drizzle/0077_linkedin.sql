-- LinkedIn for a customer: the new texts of their profile, and the people they write to (docs/LINKEDIN.md, server/linkedin.mjs). No program of ours
-- opens LinkedIn: a person copies the page there, and puts every text in by hand.
-- Only additions, so the Worker that is live while this runs keeps working (docs/DATA-MODEL.md).

-- The work on the profile. One row for each customer, made with the first thing that is saved about it.
CREATE TABLE linkedin_work (
  candidate_id TEXT PRIMARY KEY NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  -- The page of the profile as a teammate copied it. It is data, never an instruction. It goes when the profile is delivered.
  pasted TEXT CHECK (pasted IS NULL OR length(pasted) <= 30000),
  pasted_by TEXT,
  pasted_at TEXT,
  -- What a teammate sees there by eye: as it is now, and as it was before our work.
  seen_json TEXT CHECK (seen_json IS NULL OR json_valid(seen_json)),
  seen_was_json TEXT CHECK (seen_was_json IS NULL OR json_valid(seen_was_json)),
  -- The new texts, the points of the parts that come from texts, and what is wrong with the texts.
  texts_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(texts_json)),
  points_json TEXT CHECK (points_json IS NULL OR json_valid(points_json)),
  problems_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(problems_json)),
  written_at TEXT,
  written_by TEXT,
  ai TEXT CHECK (ai IS NULL OR length(ai) <= 40),
  -- What a computer of the team is asked for. Empty: nothing.
  asked TEXT CHECK (asked IS NULL OR asked IN ('write', 'check')),
  asked_by TEXT,
  asked_at TEXT,
  -- Which computer has a piece of this customer now, and until when. taken is the number of this hand-out: only its answer counts.
  taken TEXT,
  taken_by TEXT,
  taken_for TEXT CHECK (taken_for IS NULL OR taken_for IN ('profile', 'check', 'notes')),
  taken_until TEXT,
  tries INTEGER NOT NULL DEFAULT 0,
  -- Why the last piece did not work, in words for the team.
  why TEXT CHECK (why IS NULL OR length(why) <= 300),
  delivered_by TEXT,
  delivered_at TEXT,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
-- The people a customer writes to on LinkedIn: one row for each person and customer.
CREATE TABLE linkedin_people (
  id TEXT PRIMARY KEY NOT NULL,
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  -- The role it is about. Empty: none.
  match_id TEXT REFERENCES matches(id) ON DELETE SET NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 2 AND 120),
  title TEXT CHECK (title IS NULL OR length(title) BETWEEN 1 AND 200),
  company TEXT NOT NULL CHECK (length(company) BETWEEN 1 AND 160),
  -- Their profile, as https://www.linkedin.com/in/...
  url TEXT NOT NULL CHECK (length(url) BETWEEN 20 AND 200),
  -- What the customer sends: with the request, after the person accepted, and once more when no answer came.
  note TEXT CHECK (note IS NULL OR length(note) BETWEEN 1 AND 200),
  message TEXT CHECK (message IS NULL OR length(message) BETWEEN 1 AND 1000),
  follow TEXT CHECK (follow IS NULL OR length(follow) BETWEEN 1 AND 1000),
  state TEXT NOT NULL DEFAULT 'new' CHECK (state IN ('new', 'ready', 'sent', 'accepted', 'answered', 'no', 'skip')),
  -- Why no note could be written, in words for the team.
  why TEXT CHECK (why IS NULL OR length(why) <= 300),
  added_by TEXT NOT NULL,
  added_at TEXT NOT NULL,
  -- Since when it stands where it stands, and who put it there.
  state_by TEXT NOT NULL,
  state_at TEXT NOT NULL,
  -- The day in Ireland on which the request went out. The most for a day and for 7 days count these.
  sent_on TEXT CHECK (sent_on IS NULL OR length(sent_on) = 10),
  sent_by TEXT,
  accepted_at TEXT,
  message_at TEXT,
  follow_at TEXT,
  answered_at TEXT,
  UNIQUE (candidate_id, url)
);
--> statement-breakpoint
CREATE INDEX linkedin_people_state ON linkedin_people (candidate_id, state, sent_on);
--> statement-breakpoint
-- For the numbers of the app, which are read again and again: who waits for something, and who was written to in the last days. Not the whole table.
CREATE INDEX linkedin_people_waits ON linkedin_people (state) WHERE state IN ('new', 'ready', 'accepted');
--> statement-breakpoint
CREATE INDEX linkedin_people_sent ON linkedin_people (sent_on) WHERE sent_on IS NOT NULL;
