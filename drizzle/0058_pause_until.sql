-- Pause until a day: Control can pause a customer until a day, and on the morning of that day (Irish time) ApplyJet starts again by itself. Only
-- an addition that may be empty, so the Worker that is live while this runs keeps working (docs/DATA-MODEL.md).

-- The day it starts again, YYYY-MM-DD. Empty: paused until a person starts it, or running. Every start and every pause without a day empties it.
ALTER TABLE applydesk_autopilot ADD COLUMN paused_until TEXT CHECK (paused_until IS NULL OR (length(paused_until) = 10 AND paused_until GLOB '20[0-9][0-9]-[01][0-9]-[0-3][0-9]'));
--> statement-breakpoint
-- The 5-minute job asks who is due: only the few rows with a day.
CREATE INDEX applydesk_autopilot_paused_until ON applydesk_autopilot (paused_until) WHERE paused_until IS NOT NULL;
