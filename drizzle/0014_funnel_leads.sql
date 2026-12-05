CREATE TABLE funnel_leads (
  id TEXT PRIMARY KEY,
  enquiry_id TEXT REFERENCES public_enquiries(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  country TEXT NOT NULL CHECK (country IN ('IE', 'UK')),
  visa_type TEXT NOT NULL,
  permission_end TEXT,
  graduation_date TEXT,
  target_role TEXT NOT NULL,
  blocker TEXT NOT NULL CHECK (blocker IN ('no_replies', 'sponsorship', 'resume', 'no_time', 'other')),
  recommended_service TEXT NOT NULL,
  score INTEGER NOT NULL CHECK (score BETWEEN 0 AND 100),
  consent_version TEXT NOT NULL,
  marketing_opt_in INTEGER NOT NULL DEFAULT 0 CHECK (marketing_opt_in IN (0, 1)),
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  landing_page TEXT,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'call_booked', 'converted', 'closed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX funnel_leads_created ON funnel_leads(created_at DESC, id);
--> statement-breakpoint
CREATE INDEX funnel_leads_email ON funnel_leads(email, created_at DESC);
--> statement-breakpoint
CREATE TABLE intro_calls (
  id TEXT PRIMARY KEY,
  enquiry_id TEXT REFERENCES public_enquiries(id) ON DELETE SET NULL,
  lead_id TEXT REFERENCES funnel_leads(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  starts_at TEXT NOT NULL,
  duration_min INTEGER NOT NULL DEFAULT 30,
  status TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'done', 'cancelled', 'no_show')),
  created_at TEXT NOT NULL
);
--> statement-breakpoint
-- One booked call per slot: the database refuses a second booking even if two requests race.
CREATE UNIQUE INDEX intro_calls_one_per_slot ON intro_calls(starts_at) WHERE status IN ('booked', 'done');
--> statement-breakpoint
CREATE INDEX intro_calls_email ON intro_calls(email, status, starts_at);
--> statement-breakpoint
CREATE INDEX intro_calls_created ON intro_calls(created_at);
