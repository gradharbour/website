-- Customer set-up by the team (server/customer-setup.mjs). A lead who becomes a customer on a call can ask the team to
-- set up their account, fill their application form, upload their CV and turn the application service on for them.
-- Each step the team takes is one row here: what was done, how the customer asked (the channel), an optional note,
-- which staff member did it and when. The customer's own record stays the one shared record (candidates,
-- onboarding_drafts, application_permissions); this table only says who acted and on whose instruction.
-- revision is the application_permissions revision the step produced, so the customer's dashboard can say
-- "turned on by the GradHarbour team on your instruction" for the setting that is live now.
CREATE TABLE customer_setups (
  id TEXT PRIMARY KEY NOT NULL,
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  revision INTEGER,
  action TEXT NOT NULL CHECK (action IN ('account', 'profile', 'cv', 'active', 'paused', 'withdrawn')),
  channel TEXT NOT NULL CHECK (channel IN ('whatsapp-call', 'whatsapp', 'phone', 'email', 'in-person')),
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  staff_email TEXT NOT NULL,
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX customer_setups_candidate ON customer_setups(candidate_id, created_at);
