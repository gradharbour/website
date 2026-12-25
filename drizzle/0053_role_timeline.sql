-- The timeline of a role. Only new tables, two triggers, an index and two empty columns, so the live Worker works before and after it.
-- Every note of the team on a role stays, with who wrote it and when. The newest one also stands where it always stood (applications.notes,
-- applydesk_queue.note). kind: on the application, or on the row of the Apply queue. written_by is empty for a note that is older than this table.
CREATE TABLE role_notes (
  id TEXT PRIMARY KEY NOT NULL,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('application', 'queue')),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
  written_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX role_notes_role ON role_notes (match_id, created_at);
--> statement-breakpoint
CREATE INDEX role_notes_customer ON role_notes (candidate_id, created_at);
--> statement-breakpoint
-- A note that is about to be written over is kept first, whoever writes over it. When it was written nobody knows any more: the day of the
-- application, or of the step in the queue it stood at. The queue holds 500 characters of a note, and a role that is sent takes the note of the
-- queue into the one of its application.
CREATE TRIGGER role_note_of_application AFTER UPDATE OF notes ON applications
WHEN OLD.notes <> '' AND OLD.notes <> NEW.notes
  AND NOT EXISTS (SELECT 1 FROM role_notes WHERE match_id = OLD.match_id AND body = substr(OLD.notes, 1, 1000))
BEGIN
  INSERT INTO role_notes (id, match_id, candidate_id, kind, body, created_at)
    SELECT lower(hex(randomblob(16))), id, candidate_id, 'application', substr(OLD.notes, 1, 1000), OLD.created_at FROM matches WHERE id = OLD.match_id;
END;
--> statement-breakpoint
CREATE TRIGGER role_note_of_queue AFTER UPDATE OF note ON applydesk_queue
WHEN OLD.note <> '' AND OLD.note IS NOT NEW.note
  AND NOT EXISTS (SELECT 1 FROM role_notes WHERE match_id = OLD.match_id AND (substr(body, 1, 500) = OLD.note OR (kind = 'application' AND instr(body, OLD.note) > 0)))
BEGIN
  INSERT INTO role_notes (id, match_id, candidate_id, kind, body, created_at)
    SELECT lower(hex(randomblob(16))), id, candidate_id, 'queue', substr(OLD.note, 1, 1000), OLD.state_at FROM matches WHERE id = OLD.match_id;
END;
--> statement-breakpoint
-- The text of the advert a role came from, one for a role. It goes with the role. For the team only.
CREATE TABLE role_adverts (
  match_id TEXT PRIMARY KEY NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 60000),
  agent TEXT NOT NULL,
  read_at TEXT NOT NULL
);
--> statement-breakpoint
-- An offer: what they offer, in the words of the team, and the last day to answer it.
ALTER TABLE applications ADD COLUMN offer_terms TEXT;
--> statement-breakpoint
ALTER TABLE applications ADD COLUMN offer_until TEXT;
--> statement-breakpoint
CREATE INDEX applications_offer_until ON applications (offer_until) WHERE offer_until IS NOT NULL;
--> statement-breakpoint
-- The task to answer an offer ('offer-' and the id of the application) is made with the last day (updateApplication in staff.mjs). It is done
-- by itself when there is nothing left to answer, whoever changes the application: another status, no day any more, or the application is gone.
CREATE TRIGGER offer_answered AFTER UPDATE OF status, offer_until ON applications
WHEN NEW.status <> 'offer' OR COALESCE(NEW.offer_until, '') = ''
BEGIN
  UPDATE staff_tasks SET status = 'done', done_at = NEW.updated_at, updated_at = NEW.updated_at WHERE id = 'offer-' || NEW.id AND status <> 'done';
END;
--> statement-breakpoint
CREATE TRIGGER offer_gone AFTER DELETE ON applications
BEGIN
  UPDATE staff_tasks SET status = 'done', done_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = 'offer-' || OLD.id AND status <> 'done';
END;
