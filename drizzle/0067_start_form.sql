-- Adding a computer shows each step while it happens, and a customer can be kept for one computer. Only additions, and every new column may
-- be empty, so the Worker that is live while this runs keeps working (docs/DATA-MODEL.md, docs/COMPUTERS.md).

-- When each step of adding this computer was finished: {"opened": "2026-12-28T14:02:00.000Z", "python": …}. Empty: the line was not opened yet.
ALTER TABLE agent_invites ADD COLUMN steps_json TEXT CHECK (steps_json IS NULL OR (length(steps_json) <= 1000 AND json_valid(steps_json)));
--> statement-breakpoint
-- What stops it now, or what it waits for (asks: true, the person at that computer has to do something): {step, text, asks, at}. Empty: nothing.
ALTER TABLE agent_invites ADD COLUMN stuck_json TEXT CHECK (stuck_json IS NULL OR (length(stuck_json) <= 1000 AND json_valid(stuck_json)));
--> statement-breakpoint
-- The computer (agent_keys.name) that works for this customer while it is on. Empty: the first one that is free.
ALTER TABLE applydesk_autopilot ADD COLUMN computer TEXT CHECK (computer IS NULL OR length(computer) <= 40);
