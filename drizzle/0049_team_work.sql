-- Who is responsible for a customer and for one piece of work. Only adds, every column may be empty, so the live Worker keeps working.
ALTER TABLE candidates ADD COLUMN lead_email TEXT; -- the teammate responsible for this customer, empty for nobody
--> statement-breakpoint
CREATE INDEX candidates_lead ON candidates (lead_email) WHERE lead_email IS NOT NULL;
--> statement-breakpoint
ALTER TABLE applydesk_queue ADD COLUMN assignee_email TEXT; -- the role's own person, empty: the lead of its customer
--> statement-breakpoint
ALTER TABLE applydesk_queue ADD COLUMN due_on TEXT; -- the day it should be done (Irish date), empty: counted from state_at
--> statement-breakpoint
CREATE INDEX applydesk_queue_person ON applydesk_queue (assignee_email, state) WHERE assignee_email IS NOT NULL;
--> statement-breakpoint
CREATE INDEX applydesk_queue_taken ON applydesk_queue (taken_by) WHERE taken_by IS NOT NULL;
--> statement-breakpoint
ALTER TABLE applications ADD COLUMN recorded_by TEXT; -- the teammate who recorded it, empty for the customer, the software and older rows
--> statement-breakpoint
CREATE INDEX applications_follow_up ON applications (follow_up_on) WHERE follow_up_on IS NOT NULL;
--> statement-breakpoint
ALTER TABLE support_messages ADD COLUMN assignee_email TEXT; -- own person of a customer's message
--> statement-breakpoint
CREATE INDEX support_messages_open ON support_messages (created_at) WHERE replied_at IS NULL;
--> statement-breakpoint
CREATE INDEX support_replies_created ON support_replies (created_at);
--> statement-breakpoint
ALTER TABLE public_enquiries ADD COLUMN assignee_email TEXT; -- own person of a website message
--> statement-breakpoint
ALTER TABLE intro_calls ADD COLUMN assignee_email TEXT; -- who holds the call
--> statement-breakpoint
CREATE INDEX staff_tasks_done ON staff_tasks (done_at) WHERE done_at IS NOT NULL;
--> statement-breakpoint
-- What one teammate set. No row: the values for everybody. Owners have no row in booking_access, so this is a table of its own.
CREATE TABLE staff_people (
  email TEXT PRIMARY KEY NOT NULL CHECK (length(email) <= 254), -- whose values
  away_from TEXT, -- first day away (Irish date), empty: not away
  away_until TEXT, -- last day away
  cover_email TEXT, -- who does the work meanwhile, empty: the lead, else the shared list
  daily_limit INTEGER CHECK (daily_limit IS NULL OR daily_limit BETWEEN 0 AND 100), -- roles a day, empty: as everybody, 0: no limit
  daily_mail INTEGER CHECK (daily_mail IS NULL OR daily_mail IN (0, 1)), -- the morning email, empty: as everybody
  version INTEGER NOT NULL DEFAULT 1, -- plus one at each change, a save names the version it saw
  updated_by TEXT NOT NULL, -- email of the teammate
  updated_at TEXT NOT NULL, -- when, in UTC
  CHECK ((away_from IS NULL) = (away_until IS NULL) AND (away_from IS NULL OR away_from <= away_until))
) WITHOUT ROWID;
