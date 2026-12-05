-- Activity log: staff_activity now records every major change by customers, staff, agents, the system and website
-- visitors, plus sign-ins and sign-outs. Each row has a tracking id (T<yymmdd>-<8 characters>, UTC date), who did it,
-- what, on whose data (candidate_id) and when. Operations > Team > Activity searches it (server/staff.mjs).
-- Rows written before this migration get a tracking id from their row number (T<yymmdd>-L<7 hex>); the trigger gives
-- any row written without one the same kind of id, so every row can be quoted.
ALTER TABLE staff_activity ADD COLUMN tracking_id TEXT;
--> statement-breakpoint
ALTER TABLE staff_activity ADD COLUMN actor_kind TEXT NOT NULL DEFAULT 'staff' CHECK (actor_kind IN ('customer', 'staff', 'agent', 'system', 'visitor'));
--> statement-breakpoint
ALTER TABLE staff_activity ADD COLUMN candidate_id TEXT;
--> statement-breakpoint
ALTER TABLE staff_activity ADD COLUMN details TEXT CHECK (details IS NULL OR length(details) <= 4000);
--> statement-breakpoint
UPDATE staff_activity SET tracking_id = 'T' || substr(replace(occurred_at, '-', ''), 3, 6) || '-L' || printf('%07X', id) WHERE tracking_id IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX staff_activity_tracking ON staff_activity(tracking_id);
--> statement-breakpoint
CREATE INDEX staff_activity_candidate ON staff_activity(candidate_id, id);
--> statement-breakpoint
CREATE INDEX staff_activity_kind ON staff_activity(actor_kind, id);
--> statement-breakpoint
CREATE TRIGGER staff_activity_tracking_fill AFTER INSERT ON staff_activity WHEN NEW.tracking_id IS NULL
BEGIN
  UPDATE staff_activity SET tracking_id = 'T' || substr(replace(NEW.occurred_at, '-', ''), 3, 6) || '-L' || printf('%07X', NEW.id) WHERE id = NEW.id;
END;
