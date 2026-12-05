CREATE TABLE match_decision_events (
  id INTEGER PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id),
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  decision TEXT NOT NULL CHECK (decision IN ('approved', 'declined', 'withdrawn')),
  occurred_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX match_decision_events_by_candidate ON match_decision_events(candidate_id, occurred_at);
--> statement-breakpoint
CREATE INDEX match_decision_events_by_match ON match_decision_events(match_id);
--> statement-breakpoint
CREATE TRIGGER match_decision_event AFTER UPDATE OF decision, withdrawn_at ON matches
WHEN OLD.decision <> NEW.decision OR OLD.withdrawn_at IS NOT NEW.withdrawn_at
BEGIN
  INSERT INTO match_decision_events (match_id, candidate_id, decision, occurred_at)
    SELECT OLD.id, OLD.candidate_id, CASE WHEN OLD.withdrawn_at IS NOT NULL THEN 'withdrawn' ELSE OLD.decision END,
      COALESCE(OLD.withdrawn_at, OLD.decided_at)
    WHERE OLD.decision IN ('approved', 'declined') AND COALESCE(OLD.withdrawn_at, OLD.decided_at) IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM match_decision_events WHERE match_id = OLD.id);
  INSERT INTO match_decision_events (match_id, candidate_id, decision, occurred_at)
    SELECT NEW.id, NEW.candidate_id, CASE WHEN NEW.withdrawn_at IS NOT NULL THEN 'withdrawn' ELSE NEW.decision END,
      COALESCE(NEW.withdrawn_at, NEW.decided_at)
    WHERE NEW.decision IN ('approved', 'declined') AND COALESCE(NEW.withdrawn_at, NEW.decided_at) IS NOT NULL;
END;
