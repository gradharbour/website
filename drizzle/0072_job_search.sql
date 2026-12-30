-- The job search under Operations > Jobs found (docs/SCRAPE-STUDIO.md, "The job search"). Each thing the team filters by has a column of its own, worked out
-- when a job comes in (server/job-places.mjs, studio-languages.mjs and studio-keep.mjs) and not when somebody searches. "mode" and "type", the employer's own
-- words for the way of working and the contract, are not filled any more: way and terms say it. Only additions.
-- The countries of a job as codes, "GB IE". EU: from home anywhere in Europe. WW: anywhere in the world. '': it does not say. NULL: not worked out yet.
ALTER TABLE job_finds ADD COLUMN country TEXT CHECK (country IS NULL OR (length(country) <= 400 AND country NOT GLOB '*[^A-Z ]*'));
--> statement-breakpoint
-- '': the advert was read and does not say it. NULL: only its line on a list was read.
ALTER TABLE job_finds ADD COLUMN way TEXT CHECK (way IS NULL OR way IN ('remote', 'hybrid', 'office', ''));
--> statement-breakpoint
-- The kind of contract as codes in this order: full, part, perm, contract, intern. '': it does not say.
ALTER TABLE job_finds ADD COLUMN terms TEXT CHECK (terms IS NULL OR length(terms) <= 40);
--> statement-breakpoint
-- The first day the employer posted it. posted_on is the newest one.
ALTER TABLE job_finds ADD COLUMN first_on TEXT;
--> statement-breakpoint
-- The day it was posted again: the same advert with a later day, or a new advert for the same job after the last one had closed. NULL: never.
ALTER TABLE job_finds ADD COLUMN reposted_on TEXT;
--> statement-breakpoint
-- The languages it needs besides English, in groups with a space between them: every group is needed, and of a group, "fr/nl", one language is enough. "de fr/nl"
-- is German, and French or Dutch. "xx" is one it does not name. '': the advert was read and needs none. NULL: not known, because it was not read.
ALTER TABLE job_finds ADD COLUMN speaks TEXT CHECK (speaks IS NULL OR (length(speaks) <= 120 AND speaks NOT GLOB '*[^a-z /]*'));
--> statement-breakpoint
-- Those that are only a plus, "es it". '': none. NULL: the advert was not read.
ALTER TABLE job_finds ADD COLUMN speaks_plus TEXT CHECK (speaks_plus IS NULL OR (length(speaks_plus) <= 120 AND speaks_plus NOT GLOB '*[^a-z ]*'));
--> statement-breakpoint
-- The pay as numbers, in the employer's own money. pay_low alone: "from". pay_high alone: "up to". Both the same: one sum. "pay" has the words of the
-- employer only where no sum could be read from them.
ALTER TABLE job_finds ADD COLUMN pay_low REAL CHECK (pay_low IS NULL OR pay_low > 0);
--> statement-breakpoint
ALTER TABLE job_finds ADD COLUMN pay_high REAL CHECK (pay_high IS NULL OR pay_high > 0);
--> statement-breakpoint
-- Three letters, "EUR".
ALTER TABLE job_finds ADD COLUMN pay_money TEXT CHECK (pay_money IS NULL OR pay_money GLOB '[A-Z][A-Z][A-Z]');
--> statement-breakpoint
ALTER TABLE job_finds ADD COLUMN pay_per TEXT CHECK (pay_per IS NULL OR pay_per IN ('hour', 'day', 'week', 'month', 'year'));
--> statement-breakpoint
-- Searches the team keeps. query: the filters as they stand in the address, "q=sales&in=IE&way=remote". Never a customer.
CREATE TABLE job_searches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  query TEXT NOT NULL UNIQUE CHECK (length(query) BETWEEN 1 AND 2000),
  made_by TEXT NOT NULL,
  made_at TEXT NOT NULL
);
