-- Operations CRM (docs/CRM.md): settings, spam checks and lead sources on website messages, Google Meet links and
-- self-service links on intro calls, the job queue for the company Gmail bridge (alerts, invites, reminders), and
-- tasks with projects. Adds tables, columns and indexes only.
--
-- Owner settings, one JSON value per key: alerts, booking, tasks, sheet. Written only from Operations > Settings
-- (owner) or by the Gmail bridge (calendar_busy, bridge).
CREATE TABLE crm_settings (
  key TEXT PRIMARY KEY NOT NULL CHECK (length(key) BETWEEN 1 AND 40 AND key NOT GLOB '*[^a-z_]*'),
  value TEXT NOT NULL CHECK (length(value) <= 20000 AND json_valid(value)),
  updated_by TEXT,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
-- Website forms: the spam check result and where the person came from (LinkedIn, Facebook, Instagram, YouTube, X...).
ALTER TABLE public_enquiries ADD COLUMN spam_status TEXT NOT NULL DEFAULT 'clean' CHECK (spam_status IN ('clean', 'suspect', 'spam'));
--> statement-breakpoint
ALTER TABLE public_enquiries ADD COLUMN spam_reasons TEXT CHECK (spam_reasons IS NULL OR length(spam_reasons) <= 500);
--> statement-breakpoint
ALTER TABLE public_enquiries ADD COLUMN source TEXT CHECK (source IS NULL OR length(source) <= 40);
--> statement-breakpoint
ALTER TABLE public_enquiries ADD COLUMN source_detail TEXT CHECK (source_detail IS NULL OR length(source_detail) <= 300);
--> statement-breakpoint
-- The Gmail conversation where the team answered (found by the Gmail bridge), for an Open in Gmail link.
ALTER TABLE public_enquiries ADD COLUMN gmail_thread TEXT CHECK (gmail_thread IS NULL OR (length(gmail_thread) BETWEEN 6 AND 64 AND gmail_thread NOT GLOB '*[^A-Za-z0-9_-]*'));
--> statement-breakpoint
CREATE INDEX public_enquiries_spam ON public_enquiries(spam_status, created_at DESC, id);
--> statement-breakpoint
-- Blocked submissions are not saved (bots, fake or throwaway email addresses). Only a count per day is kept.
CREATE TABLE crm_daily_counts (
  day TEXT NOT NULL CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  name TEXT NOT NULL CHECK (name IN ('bot', 'fake_email', 'disposable_email', 'typo_email')),
  total INTEGER NOT NULL DEFAULT 0 CHECK (total >= 0),
  PRIMARY KEY (day, name)
);
--> statement-breakpoint
-- Intro calls: the guest's optional WhatsApp number, the Google Calendar event with its Meet link, and who cancelled or
-- moved the call. The guest's private move-or-cancel link is signed (docs/CRM.md), so it is not stored.
ALTER TABLE intro_calls ADD COLUMN phone TEXT CHECK (phone IS NULL OR length(phone) <= 30);
--> statement-breakpoint
ALTER TABLE intro_calls ADD COLUMN meet_url TEXT CHECK (meet_url IS NULL OR (meet_url LIKE 'https://meet.google.com/%' AND length(meet_url) <= 120));
--> statement-breakpoint
ALTER TABLE intro_calls ADD COLUMN calendar_event_id TEXT CHECK (calendar_event_id IS NULL OR length(calendar_event_id) <= 200);
--> statement-breakpoint
ALTER TABLE intro_calls ADD COLUMN cancelled_at TEXT;
--> statement-breakpoint
ALTER TABLE intro_calls ADD COLUMN cancelled_by TEXT CHECK (cancelled_by IS NULL OR length(cancelled_by) <= 254);
--> statement-breakpoint
ALTER TABLE intro_calls ADD COLUMN moved_from TEXT;
--> statement-breakpoint
-- Messages are joined to their form's answers by enquiry_id (the Messages list, its form filter and exports).
CREATE INDEX intro_calls_enquiry ON intro_calls(enquiry_id);
--> statement-breakpoint
CREATE INDEX funnel_leads_enquiry ON funnel_leads(enquiry_id);
--> statement-breakpoint
-- Work for the company Gmail bridge (docs/crm-bridge.gs): emails to send and calendar events to create, move or
-- cancel. The bridge claims due jobs with a short lease and reports each result. Email text is written when the job
-- is claimed, from the current record, so a moved or cancelled call never gets an out-of-date email.
CREATE TABLE crm_jobs (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('mail', 'calendar')),
  topic TEXT NOT NULL CHECK (topic IN ('form-alert', 'booking-confirmation', 'booking-reminder', 'booking-moved', 'booking-cancelled',
    'task-assigned', 'calendar-create', 'calendar-move', 'calendar-cancel')),
  ref_id TEXT NOT NULL,
  recipient TEXT CHECK (recipient IS NULL OR length(recipient) <= 254),
  dedupe TEXT NOT NULL UNIQUE CHECK (length(dedupe) <= 400),
  not_before TEXT NOT NULL,
  created_at TEXT NOT NULL,
  lease_id TEXT,
  lease_until TEXT,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  done_at TEXT,
  result TEXT CHECK (result IS NULL OR length(result) <= 2000),
  error TEXT CHECK (error IS NULL OR length(error) <= 500)
);
--> statement-breakpoint
CREATE INDEX crm_jobs_due ON crm_jobs(done_at, not_before, created_at);
--> statement-breakpoint
CREATE INDEX crm_jobs_ref ON crm_jobs(ref_id, topic);
--> statement-breakpoint
-- Tasks and projects for the team (Operations > Tasks).
CREATE TABLE staff_projects (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  description TEXT CHECK (description IS NULL OR length(description) <= 2000),
  owner_email TEXT CHECK (owner_email IS NULL OR length(owner_email) <= 254),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'done')),
  due_on TEXT CHECK (due_on IS NULL OR due_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE staff_tasks (
  id TEXT PRIMARY KEY NOT NULL,
  project_id TEXT REFERENCES staff_projects(id) ON DELETE SET NULL,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 4000),
  status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'doing', 'waiting', 'done')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  assignee_email TEXT CHECK (assignee_email IS NULL OR length(assignee_email) <= 254),
  due_on TEXT CHECK (due_on IS NULL OR due_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  contact_email TEXT CHECK (contact_email IS NULL OR length(contact_email) <= 254),
  enquiry_id TEXT REFERENCES public_enquiries(id) ON DELETE SET NULL,
  checklist TEXT NOT NULL DEFAULT '[]' CHECK (length(checklist) <= 8000 AND json_valid(checklist)),
  position REAL NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  done_at TEXT
);
--> statement-breakpoint
CREATE INDEX staff_tasks_board ON staff_tasks(status, position, created_at);
--> statement-breakpoint
CREATE INDEX staff_tasks_assignee ON staff_tasks(assignee_email, status, due_on);
--> statement-breakpoint
CREATE INDEX staff_tasks_project ON staff_tasks(project_id, status);
--> statement-breakpoint
CREATE INDEX staff_tasks_contact ON staff_tasks(contact_email);
--> statement-breakpoint
CREATE TABLE staff_task_comments (
  id TEXT PRIMARY KEY NOT NULL,
  task_id TEXT NOT NULL REFERENCES staff_tasks(id) ON DELETE CASCADE,
  author_email TEXT NOT NULL,
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX staff_task_comments_task ON staff_task_comments(task_id, created_at);
