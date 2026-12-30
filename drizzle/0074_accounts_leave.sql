-- Accounts that never had a service (docs/DATABASE-PAGE.md, "Accounts without a service"; server/accounts.mjs). The team decides about each: it stays, it is churned, or an owner deletes it.
-- The person can leave, or delete the account, in their dashboard. Only additions.
-- service_deletion_requests: until now every row waited for an owner. A row with goes_on goes by itself on that day, and until then the account can stay.
-- how: 'self' the person deleted their account, 'team' an owner did (by_email). A row without it is a customer's request, as before.
-- candidates.standing: 'kept' a teammate looked at the account and it stays; 'churned' it is gone for now: in no list of the daily work and without automatic emails, but nothing of it is lost.
-- standing_at, standing_by: since when, and which teammate, or 'self' when the person left. Empty: nobody decided anything yet.
-- candidates.used_on: the day somebody last opened the dashboard of this account. Empty until the next night for accounts from before.
ALTER TABLE service_deletion_requests ADD COLUMN how TEXT CHECK (how IS NULL OR how IN ('self', 'team'));
--> statement-breakpoint
ALTER TABLE service_deletion_requests ADD COLUMN goes_on TEXT;
--> statement-breakpoint
ALTER TABLE service_deletion_requests ADD COLUMN by_email TEXT;
--> statement-breakpoint
ALTER TABLE candidates ADD COLUMN used_on TEXT;
--> statement-breakpoint
ALTER TABLE candidates ADD COLUMN standing TEXT CHECK (standing IS NULL OR standing IN ('kept', 'churned'));
--> statement-breakpoint
ALTER TABLE candidates ADD COLUMN standing_at TEXT;
--> statement-breakpoint
ALTER TABLE candidates ADD COLUMN standing_by TEXT;
