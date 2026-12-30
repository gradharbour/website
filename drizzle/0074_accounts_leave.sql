-- Accounts that never had a service can leave (docs/DATABASE-PAGE.md, "Accounts without a service"; server/accounts.mjs).
-- service_deletion_requests: until now every row waited for an owner. A row with goes_on goes by itself on that day, and until then the account can stay.
-- how: 'self' the person deleted their account, 'team' an owner did (by_email), 'unused' nobody logged in for a long time. A row without these is a customer's request, as before.
-- candidates.used_on: the day somebody last opened the dashboard of this account. Empty until the next night for accounts from before. Only additions.
ALTER TABLE service_deletion_requests ADD COLUMN how TEXT CHECK (how IS NULL OR how IN ('self', 'team', 'unused'));
--> statement-breakpoint
ALTER TABLE service_deletion_requests ADD COLUMN goes_on TEXT;
--> statement-breakpoint
ALTER TABLE service_deletion_requests ADD COLUMN by_email TEXT;
--> statement-breakpoint
ALTER TABLE candidates ADD COLUMN used_on TEXT;
