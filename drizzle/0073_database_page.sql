-- Operations > Database (docs/DATABASE-PAGE.md): what a person archived or deleted there stays in its own table with a mark, so nothing is sent, read or made twice
-- because its row is missing, and it can be put back as it was.
-- shelf: 'archived' is kept, and out of the lists where the team works. 'deleted' is out of everything: it can be put back for 30 days, then the nightly run
-- removes the row (dpNightly, server/data-page.mjs). NULL: in use. shelf_at: when. shelf_by: which teammate.
-- A query that lists, counts, tells about or acts on these rows says "shelf IS NULL". What a customer sees of their own also shows what was archived:
-- "shelf IS NOT 'deleted'". server/check-data-shelf.mjs looks at both. An older version of the site knows no mark and shows the rows as before. Only additions.
ALTER TABLE public_enquiries ADD COLUMN shelf TEXT CHECK (shelf IS NULL OR shelf IN ('archived', 'deleted'));
--> statement-breakpoint
ALTER TABLE public_enquiries ADD COLUMN shelf_at TEXT;
--> statement-breakpoint
ALTER TABLE public_enquiries ADD COLUMN shelf_by TEXT;
--> statement-breakpoint
CREATE INDEX public_enquiries_shelf ON public_enquiries (shelf, shelf_at) WHERE shelf IS NOT NULL;
--> statement-breakpoint
ALTER TABLE funnel_leads ADD COLUMN shelf TEXT CHECK (shelf IS NULL OR shelf IN ('archived', 'deleted'));
--> statement-breakpoint
ALTER TABLE funnel_leads ADD COLUMN shelf_at TEXT;
--> statement-breakpoint
ALTER TABLE funnel_leads ADD COLUMN shelf_by TEXT;
--> statement-breakpoint
CREATE INDEX funnel_leads_shelf ON funnel_leads (shelf, shelf_at) WHERE shelf IS NOT NULL;
--> statement-breakpoint
ALTER TABLE early_access_signups ADD COLUMN shelf TEXT CHECK (shelf IS NULL OR shelf IN ('archived', 'deleted'));
--> statement-breakpoint
ALTER TABLE early_access_signups ADD COLUMN shelf_at TEXT;
--> statement-breakpoint
ALTER TABLE early_access_signups ADD COLUMN shelf_by TEXT;
--> statement-breakpoint
CREATE INDEX early_access_signups_shelf ON early_access_signups (shelf, shelf_at) WHERE shelf IS NOT NULL;
--> statement-breakpoint
ALTER TABLE intro_calls ADD COLUMN shelf TEXT CHECK (shelf IS NULL OR shelf IN ('archived', 'deleted'));
--> statement-breakpoint
ALTER TABLE intro_calls ADD COLUMN shelf_at TEXT;
--> statement-breakpoint
ALTER TABLE intro_calls ADD COLUMN shelf_by TEXT;
--> statement-breakpoint
CREATE INDEX intro_calls_shelf ON intro_calls (shelf, shelf_at) WHERE shelf IS NOT NULL;
--> statement-breakpoint
ALTER TABLE crm_people ADD COLUMN shelf TEXT CHECK (shelf IS NULL OR shelf IN ('archived', 'deleted'));
--> statement-breakpoint
ALTER TABLE crm_people ADD COLUMN shelf_at TEXT;
--> statement-breakpoint
ALTER TABLE crm_people ADD COLUMN shelf_by TEXT;
--> statement-breakpoint
CREATE INDEX crm_people_shelf ON crm_people (shelf, shelf_at) WHERE shelf IS NOT NULL;
--> statement-breakpoint
ALTER TABLE crm_companies ADD COLUMN shelf TEXT CHECK (shelf IS NULL OR shelf IN ('archived', 'deleted'));
--> statement-breakpoint
ALTER TABLE crm_companies ADD COLUMN shelf_at TEXT;
--> statement-breakpoint
ALTER TABLE crm_companies ADD COLUMN shelf_by TEXT;
--> statement-breakpoint
CREATE INDEX crm_companies_shelf ON crm_companies (shelf, shelf_at) WHERE shelf IS NOT NULL;
--> statement-breakpoint
ALTER TABLE hiring_contacts ADD COLUMN shelf TEXT CHECK (shelf IS NULL OR shelf IN ('archived', 'deleted'));
--> statement-breakpoint
ALTER TABLE hiring_contacts ADD COLUMN shelf_at TEXT;
--> statement-breakpoint
ALTER TABLE hiring_contacts ADD COLUMN shelf_by TEXT;
--> statement-breakpoint
CREATE INDEX hiring_contacts_shelf ON hiring_contacts (shelf, shelf_at) WHERE shelf IS NOT NULL;
--> statement-breakpoint
ALTER TABLE support_messages ADD COLUMN shelf TEXT CHECK (shelf IS NULL OR shelf IN ('archived', 'deleted'));
--> statement-breakpoint
ALTER TABLE support_messages ADD COLUMN shelf_at TEXT;
--> statement-breakpoint
ALTER TABLE support_messages ADD COLUMN shelf_by TEXT;
--> statement-breakpoint
CREATE INDEX support_messages_shelf ON support_messages (shelf, shelf_at) WHERE shelf IS NOT NULL;
--> statement-breakpoint
ALTER TABLE inbound_mail ADD COLUMN shelf TEXT CHECK (shelf IS NULL OR shelf IN ('archived', 'deleted'));
--> statement-breakpoint
ALTER TABLE inbound_mail ADD COLUMN shelf_at TEXT;
--> statement-breakpoint
ALTER TABLE inbound_mail ADD COLUMN shelf_by TEXT;
--> statement-breakpoint
CREATE INDEX inbound_mail_shelf ON inbound_mail (shelf, shelf_at) WHERE shelf IS NOT NULL;
--> statement-breakpoint
ALTER TABLE wa_chats ADD COLUMN shelf TEXT CHECK (shelf IS NULL OR shelf IN ('archived', 'deleted'));
--> statement-breakpoint
ALTER TABLE wa_chats ADD COLUMN shelf_at TEXT;
--> statement-breakpoint
ALTER TABLE wa_chats ADD COLUMN shelf_by TEXT;
--> statement-breakpoint
CREATE INDEX wa_chats_shelf ON wa_chats (shelf, shelf_at) WHERE shelf IS NOT NULL;
--> statement-breakpoint
ALTER TABLE employer_mails ADD COLUMN shelf TEXT CHECK (shelf IS NULL OR shelf IN ('archived', 'deleted'));
--> statement-breakpoint
ALTER TABLE employer_mails ADD COLUMN shelf_at TEXT;
--> statement-breakpoint
ALTER TABLE employer_mails ADD COLUMN shelf_by TEXT;
--> statement-breakpoint
CREATE INDEX employer_mails_shelf ON employer_mails (shelf, shelf_at) WHERE shelf IS NOT NULL;
--> statement-breakpoint
ALTER TABLE mail_drafts ADD COLUMN shelf TEXT CHECK (shelf IS NULL OR shelf IN ('archived', 'deleted'));
--> statement-breakpoint
ALTER TABLE mail_drafts ADD COLUMN shelf_at TEXT;
--> statement-breakpoint
ALTER TABLE mail_drafts ADD COLUMN shelf_by TEXT;
--> statement-breakpoint
CREATE INDEX mail_drafts_shelf ON mail_drafts (shelf, shelf_at) WHERE shelf IS NOT NULL;
--> statement-breakpoint
ALTER TABLE outreach_mails ADD COLUMN shelf TEXT CHECK (shelf IS NULL OR shelf IN ('archived', 'deleted'));
--> statement-breakpoint
ALTER TABLE outreach_mails ADD COLUMN shelf_at TEXT;
--> statement-breakpoint
ALTER TABLE outreach_mails ADD COLUMN shelf_by TEXT;
--> statement-breakpoint
CREATE INDEX outreach_mails_shelf ON outreach_mails (shelf, shelf_at) WHERE shelf IS NOT NULL;
--> statement-breakpoint
ALTER TABLE job_finds ADD COLUMN shelf TEXT CHECK (shelf IS NULL OR shelf IN ('archived', 'deleted'));
--> statement-breakpoint
ALTER TABLE job_finds ADD COLUMN shelf_at TEXT;
--> statement-breakpoint
ALTER TABLE job_finds ADD COLUMN shelf_by TEXT;
--> statement-breakpoint
CREATE INDEX job_finds_shelf ON job_finds (shelf, shelf_at) WHERE shelf IS NOT NULL;
--> statement-breakpoint
ALTER TABLE staff_tasks ADD COLUMN shelf TEXT CHECK (shelf IS NULL OR shelf IN ('archived', 'deleted'));
--> statement-breakpoint
ALTER TABLE staff_tasks ADD COLUMN shelf_at TEXT;
--> statement-breakpoint
ALTER TABLE staff_tasks ADD COLUMN shelf_by TEXT;
--> statement-breakpoint
CREATE INDEX staff_tasks_shelf ON staff_tasks (shelf, shelf_at) WHERE shelf IS NOT NULL;
