-- Contacts database: one clean record per person and per company, deals, and one timeline of activities.
-- Website forms and customer accounts flow in on their own. Staff add people by hand or with a CSV import, and a
-- signed feed can send prospects from a scraper. Rules live in server/crm-records.mjs:
--   * Email is the key: one person per lower-case email. Merged duplicates keep their row, pointing at the winner.
--   * Customer status comes only from paid services (customer_services), never from a form, an import or a scraper.
--   * Imports and scrapers only fill blank fields. They never overwrite what a person typed or staff entered.
--   * Erased people are kept out for good with a hash of their email in crm_suppressions.

-- One row per CSV import or scraper batch, so a batch can be undone.
CREATE TABLE crm_imports (
  id TEXT PRIMARY KEY NOT NULL,
  object TEXT NOT NULL CHECK (object IN ('people', 'companies')),
  source TEXT NOT NULL CHECK (source IN ('import', 'scraper')),
  source_detail TEXT NOT NULL DEFAULT '' CHECK (length(source_detail) <= 120),
  file_name TEXT NOT NULL DEFAULT '' CHECK (length(file_name) <= 200),
  rows_total INTEGER NOT NULL DEFAULT 0 CHECK (rows_total >= 0),
  rows_added INTEGER NOT NULL DEFAULT 0 CHECK (rows_added >= 0),
  rows_updated INTEGER NOT NULL DEFAULT 0 CHECK (rows_updated >= 0),
  rows_skipped INTEGER NOT NULL DEFAULT 0 CHECK (rows_skipped >= 0),
  created_by TEXT NOT NULL CHECK (length(created_by) <= 254),
  created_at TEXT NOT NULL,
  undone_by TEXT CHECK (undone_by IS NULL OR length(undone_by) <= 254),
  undone_at TEXT,
  CHECK ((undone_by IS NULL) = (undone_at IS NULL))
);
--> statement-breakpoint
-- Organisations: employers GradHarbour places graduates with, universities, agencies and partners.
CREATE TABLE crm_companies (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  domain TEXT CHECK (domain IS NULL OR (length(domain) BETWEEN 3 AND 120 AND domain = lower(domain) AND domain NOT LIKE '% %')),
  website TEXT CHECK (website IS NULL OR (website LIKE 'https://%' AND length(website) <= 300)),
  linkedin_url TEXT CHECK (linkedin_url IS NULL OR (linkedin_url LIKE 'https://%linkedin.com/%' AND length(linkedin_url) <= 300)),
  kind TEXT NOT NULL DEFAULT 'employer' CHECK (kind IN ('employer', 'university', 'agency', 'partner', 'other')),
  industry TEXT CHECK (industry IS NULL OR length(industry) <= 80),
  size TEXT CHECK (size IS NULL OR size IN ('1-10', '11-50', '51-200', '201-1000', '1000+')),
  city TEXT CHECK (city IS NULL OR length(city) <= 80),
  owner_email TEXT CHECK (owner_email IS NULL OR length(owner_email) <= 254),
  source TEXT NOT NULL CHECK (source IN ('website', 'account', 'import', 'scraper', 'manual')),
  source_detail TEXT NOT NULL DEFAULT '' CHECK (length(source_detail) <= 120),
  import_id TEXT REFERENCES crm_imports(id) ON DELETE SET NULL,
  merged_into TEXT REFERENCES crm_companies(id) ON DELETE SET NULL,
  created_by TEXT NOT NULL CHECK (length(created_by) <= 254),
  created_at TEXT NOT NULL,
  updated_by TEXT NOT NULL CHECK (length(updated_by) <= 254),
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX crm_companies_domain ON crm_companies(domain) WHERE domain IS NOT NULL;
--> statement-breakpoint
CREATE INDEX crm_companies_name ON crm_companies(merged_into, name COLLATE NOCASE);
--> statement-breakpoint
-- People. lifecycle is the stage staff or the website set; the shown stage becomes customer or past_customer from
-- paid services. kind keeps graduates, employer contacts and partners apart.
CREATE TABLE crm_people (
  id TEXT PRIMARY KEY NOT NULL,
  email TEXT NOT NULL UNIQUE CHECK (length(email) BETWEEN 3 AND 254 AND email = lower(email) AND email LIKE '%_@_%.__%' AND email NOT LIKE '% %'),
  first_name TEXT NOT NULL DEFAULT '' CHECK (length(first_name) <= 80),
  last_name TEXT NOT NULL DEFAULT '' CHECK (length(last_name) <= 80),
  phone TEXT CHECK (phone IS NULL OR length(phone) <= 30),
  job_title TEXT CHECK (job_title IS NULL OR length(job_title) <= 120),
  company_id TEXT REFERENCES crm_companies(id) ON DELETE SET NULL,
  linkedin_url TEXT CHECK (linkedin_url IS NULL OR (linkedin_url LIKE 'https://%linkedin.com/%' AND length(linkedin_url) <= 300)),
  city TEXT CHECK (city IS NULL OR length(city) <= 80),
  kind TEXT NOT NULL DEFAULT 'graduate' CHECK (kind IN ('graduate', 'employer', 'partner', 'other')),
  lifecycle TEXT NOT NULL DEFAULT 'lead' CHECK (lifecycle IN ('prospect', 'subscriber', 'lead', 'qualified', 'other')),
  lead_status TEXT NOT NULL DEFAULT 'new' CHECK (lead_status IN ('new', 'attempting', 'connected', 'bad_timing', 'unqualified')),
  owner_email TEXT CHECK (owner_email IS NULL OR length(owner_email) <= 254),
  source TEXT NOT NULL CHECK (source IN ('website', 'account', 'import', 'scraper', 'manual')),
  source_detail TEXT NOT NULL DEFAULT '' CHECK (length(source_detail) <= 120),
  latest_source TEXT CHECK (latest_source IS NULL OR latest_source IN ('website', 'account', 'import', 'scraper', 'manual')),
  latest_source_at TEXT,
  consent TEXT NOT NULL DEFAULT 'none' CHECK (consent IN ('none', 'opt_in', 'customer', 'legitimate_interest')),
  consent_at TEXT,
  consent_note TEXT NOT NULL DEFAULT '' CHECK (length(consent_note) <= 200),
  do_not_contact INTEGER NOT NULL DEFAULT 0 CHECK (do_not_contact IN (0, 1)),
  dnc_reason TEXT NOT NULL DEFAULT '' CHECK (length(dnc_reason) <= 200),
  dnc_at TEXT,
  email_status TEXT NOT NULL DEFAULT 'unknown' CHECK (email_status IN ('unknown', 'valid', 'risky', 'invalid', 'bounced')),
  confidence INTEGER CHECK (confidence IS NULL OR confidence BETWEEN 0 AND 100),
  tags TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags) AND json_type(tags) = 'array' AND length(tags) <= 600),
  needs_review INTEGER NOT NULL DEFAULT 0 CHECK (needs_review IN (0, 1)),
  review_reason TEXT NOT NULL DEFAULT '' CHECK (length(review_reason) <= 200),
  candidate_id TEXT REFERENCES candidates(id) ON DELETE SET NULL,
  import_id TEXT REFERENCES crm_imports(id) ON DELETE SET NULL,
  merged_into TEXT REFERENCES crm_people(id) ON DELETE SET NULL,
  last_activity_at TEXT,
  created_by TEXT NOT NULL CHECK (length(created_by) <= 254),
  created_at TEXT NOT NULL,
  updated_by TEXT NOT NULL CHECK (length(updated_by) <= 254),
  updated_at TEXT NOT NULL,
  CHECK ((do_not_contact = 1) = (dnc_at IS NOT NULL)),
  CHECK (merged_into IS NULL OR merged_into <> id)
);
--> statement-breakpoint
CREATE INDEX crm_people_list ON crm_people(merged_into, kind, lifecycle, updated_at);
--> statement-breakpoint
CREATE INDEX crm_people_company ON crm_people(company_id);
--> statement-breakpoint
CREATE INDEX crm_people_candidate ON crm_people(candidate_id);
--> statement-breakpoint
CREATE INDEX crm_people_import ON crm_people(import_id);
--> statement-breakpoint
-- Deals: a sale in progress, in euro cents.
CREATE TABLE crm_deals (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  stage TEXT NOT NULL DEFAULT 'new' CHECK (stage IN ('new', 'qualified', 'proposal', 'won', 'lost')),
  amount_cents INTEGER NOT NULL DEFAULT 0 CHECK (amount_cents BETWEEN 0 AND 100000000),
  close_on TEXT CHECK (close_on IS NULL OR close_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  service TEXT CHECK (service IS NULL OR length(service) BETWEEN 1 AND 40),
  person_id TEXT REFERENCES crm_people(id) ON DELETE SET NULL,
  company_id TEXT REFERENCES crm_companies(id) ON DELETE SET NULL,
  owner_email TEXT CHECK (owner_email IS NULL OR length(owner_email) <= 254),
  lost_reason TEXT NOT NULL DEFAULT '' CHECK (length(lost_reason) <= 200),
  closed_at TEXT,
  created_by TEXT NOT NULL CHECK (length(created_by) <= 254),
  created_at TEXT NOT NULL,
  updated_by TEXT NOT NULL CHECK (length(updated_by) <= 254),
  updated_at TEXT NOT NULL,
  CHECK ((stage IN ('won', 'lost')) = (closed_at IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX crm_deals_stage ON crm_deals(stage, updated_at);
--> statement-breakpoint
CREATE INDEX crm_deals_person ON crm_deals(person_id);
--> statement-breakpoint
CREATE INDEX crm_deals_company ON crm_deals(company_id);
--> statement-breakpoint
-- The timeline. external_ref stops a feed from logging the same thing twice.
CREATE TABLE crm_activities (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('note', 'email', 'call', 'meeting', 'linkedin', 'social', 'import', 'stage', 'merge', 'edit')),
  direction TEXT CHECK (direction IS NULL OR direction IN ('in', 'out')),
  subject TEXT NOT NULL DEFAULT '' CHECK (length(subject) <= 200),
  body TEXT NOT NULL DEFAULT '' CHECK (length(body) <= 4000),
  occurred_at TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (length(source) BETWEEN 1 AND 40),
  external_ref TEXT CHECK (external_ref IS NULL OR length(external_ref) BETWEEN 1 AND 200),
  person_id TEXT REFERENCES crm_people(id) ON DELETE CASCADE,
  company_id TEXT REFERENCES crm_companies(id) ON DELETE CASCADE,
  deal_id TEXT REFERENCES crm_deals(id) ON DELETE CASCADE,
  created_by TEXT NOT NULL CHECK (length(created_by) <= 254),
  created_at TEXT NOT NULL,
  CHECK (person_id IS NOT NULL OR company_id IS NOT NULL OR deal_id IS NOT NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX crm_activities_external ON crm_activities(source, external_ref) WHERE external_ref IS NOT NULL;
--> statement-breakpoint
CREATE INDEX crm_activities_person ON crm_activities(person_id, occurred_at);
--> statement-breakpoint
CREATE INDEX crm_activities_company ON crm_activities(company_id, occurred_at);
--> statement-breakpoint
CREATE INDEX crm_activities_deal ON crm_activities(deal_id, occurred_at);
--> statement-breakpoint
-- Saved filters ("lists"), shared by the team.
CREATE TABLE crm_lists (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL UNIQUE CHECK (length(name) BETWEEN 1 AND 60),
  object TEXT NOT NULL CHECK (object IN ('people', 'companies', 'deals')),
  filter TEXT NOT NULL CHECK (json_valid(filter) AND json_type(filter) = 'object' AND length(filter) <= 1000),
  created_by TEXT NOT NULL CHECK (length(created_by) <= 254),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
-- Emails of erased people, as SHA-256 hex of the lower-case email, so no form, import or feed brings them back.
CREATE TABLE crm_suppressions (
  email_hash TEXT PRIMARY KEY NOT NULL CHECK (length(email_hash) = 64 AND email_hash NOT GLOB '*[^0-9a-f]*'),
  reason TEXT NOT NULL CHECK (reason IN ('erased', 'request')),
  created_by TEXT NOT NULL CHECK (length(created_by) <= 254),
  created_at TEXT NOT NULL
);
