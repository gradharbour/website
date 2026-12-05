CREATE TABLE early_access_signups (
  email TEXT PRIMARY KEY COLLATE NOCASE NOT NULL,
  created_at TEXT NOT NULL,
  consent_version TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE candidates (
  id TEXT PRIMARY KEY NOT NULL,
  email TEXT NOT NULL,
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE candidate_profiles (
  candidate_id TEXT PRIMARY KEY NOT NULL REFERENCES candidates(id),
  name TEXT NOT NULL,
  location TEXT NOT NULL,
  education_level TEXT NOT NULL,
  target_roles TEXT NOT NULL,
  skills TEXT NOT NULL,
  employment_preferences TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE candidate_cvs (
  candidate_id TEXT PRIMARY KEY NOT NULL REFERENCES candidates(id),
  id TEXT UNIQUE NOT NULL,
  filename TEXT NOT NULL,
  bytes INTEGER NOT NULL CHECK (bytes > 0 AND bytes <= 5242880),
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE cv_cleanup (
  id TEXT PRIMARY KEY NOT NULL,
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  created_at TEXT NOT NULL,
  ready INTEGER NOT NULL DEFAULT 0 CHECK (ready IN (0, 1))
);
--> statement-breakpoint
CREATE INDEX cv_cleanup_candidate ON cv_cleanup (candidate_id, created_at);
--> statement-breakpoint
CREATE TABLE matches (
  id TEXT PRIMARY KEY NOT NULL,
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  company TEXT NOT NULL,
  role TEXT NOT NULL,
  location TEXT NOT NULL,
  url TEXT NOT NULL,
  notes TEXT NOT NULL,
  decision TEXT NOT NULL DEFAULT 'pending' CHECK (decision IN ('pending', 'approved', 'declined')),
  created_at TEXT NOT NULL,
  decided_at TEXT
);
--> statement-breakpoint
CREATE INDEX matches_candidate_created ON matches (candidate_id, created_at);
--> statement-breakpoint
CREATE TABLE applications (
  id TEXT PRIMARY KEY NOT NULL,
  match_id TEXT UNIQUE NOT NULL REFERENCES matches(id),
  status TEXT NOT NULL CHECK (status IN ('submitted', 'interview', 'offer', 'rejected', 'withdrawn')),
  notes TEXT NOT NULL,
  evidence_url TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE support_messages (
  id TEXT PRIMARY KEY NOT NULL,
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  message TEXT NOT NULL,
  created_at TEXT NOT NULL,
  reply TEXT,
  replied_at TEXT
);
--> statement-breakpoint
CREATE INDEX support_candidate_created ON support_messages (candidate_id, created_at);

ALTER TABLE matches ADD COLUMN withdrawn_at TEXT;
--> statement-breakpoint
CREATE TABLE signup_rate_limits (
  bucket TEXT NOT NULL,
  window INTEGER NOT NULL,
  attempts INTEGER NOT NULL,
  PRIMARY KEY (bucket, window)
);
--> statement-breakpoint
CREATE INDEX signup_rate_limits_window ON signup_rate_limits(window);
--> statement-breakpoint
CREATE TABLE staff_activity (
  id INTEGER PRIMARY KEY,
  actor_id TEXT NOT NULL,
  actor_email TEXT NOT NULL,
  action TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  occurred_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE support_replies (
  id INTEGER PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES support_messages(id) ON DELETE CASCADE,
  reply TEXT NOT NULL,
  created_at TEXT NOT NULL,
  actor_email TEXT
);
--> statement-breakpoint
CREATE INDEX support_replies_message ON support_replies(message_id, id);
--> statement-breakpoint
INSERT INTO support_replies (message_id, reply, created_at)
SELECT id, reply, COALESCE(replied_at, created_at) FROM support_messages WHERE reply IS NOT NULL;

CREATE TABLE public_enquiries (
  id TEXT PRIMARY KEY,
  reply_email TEXT,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX public_enquiries_created ON public_enquiries(created_at DESC, id);

ALTER TABLE public_enquiries ADD COLUMN workflow_status TEXT NOT NULL DEFAULT 'new'
  CHECK (workflow_status IN ('new', 'replied', 'closed'));
--> statement-breakpoint
CREATE INDEX public_enquiries_workflow ON public_enquiries(workflow_status, created_at DESC, id);

CREATE TABLE booking_mail (
  id TEXT PRIMARY KEY,
  enquiry_id TEXT NOT NULL REFERENCES public_enquiries(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('customer', 'staff')),
  created_at TEXT NOT NULL,
  lease_id TEXT,
  lease_until TEXT,
  sent_at TEXT,
  UNIQUE (enquiry_id, kind)
);
--> statement-breakpoint
CREATE INDEX booking_mail_pending ON booking_mail(sent_at, created_at, lease_until);

CREATE TABLE booking_access (
  email TEXT PRIMARY KEY NOT NULL,
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  updated_at TEXT NOT NULL
);

CREATE TABLE application_cv_versions (
  id TEXT PRIMARY KEY NOT NULL,
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  match_id TEXT NOT NULL REFERENCES matches(id),
  filename TEXT NOT NULL,
  bytes INTEGER NOT NULL CHECK (bytes > 0 AND bytes <= 5242880),
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX application_cv_match ON application_cv_versions(match_id, created_at, id);
--> statement-breakpoint
ALTER TABLE matches ADD COLUMN review_cv_id TEXT REFERENCES application_cv_versions(id);
--> statement-breakpoint
ALTER TABLE applications ADD COLUMN cv_version_id TEXT REFERENCES application_cv_versions(id);
--> statement-breakpoint
ALTER TABLE applications ADD COLUMN submitted_on TEXT;
--> statement-breakpoint
ALTER TABLE applications ADD COLUMN first_interview_at TEXT;
--> statement-breakpoint
ALTER TABLE applications ADD COLUMN first_offer_at TEXT;

--> statement-breakpoint
ALTER TABLE applications ADD COLUMN follow_up_on TEXT;
--> statement-breakpoint
CREATE TABLE application_status_events (
  id INTEGER PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES applications(id),
  status TEXT NOT NULL CHECK (status IN ('submitted', 'interview', 'offer', 'rejected', 'withdrawn')),
  occurred_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX application_status_events_order ON application_status_events (application_id, id);
--> statement-breakpoint
CREATE TRIGGER application_status_event AFTER UPDATE OF status ON applications
WHEN OLD.status <> NEW.status
BEGIN
  INSERT INTO application_status_events (application_id, status, occurred_at)
    SELECT OLD.id, OLD.status, OLD.updated_at WHERE OLD.status <> 'submitted'
      AND NOT EXISTS (SELECT 1 FROM application_status_events WHERE application_id = OLD.id);
  INSERT INTO application_status_events (application_id, status, occurred_at)
    VALUES (NEW.id, NEW.status, NEW.updated_at);
END;

CREATE TABLE match_decision_events (
  id INTEGER PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id),
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  decision TEXT NOT NULL CHECK (decision IN ('approved', 'declined', 'withdrawn')),
  occurred_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX match_decision_events_by_candidate ON match_decision_events(candidate_id, occurred_at);
--> statement-breakpoint
CREATE INDEX match_decision_events_by_match ON match_decision_events(match_id);
--> statement-breakpoint
CREATE TRIGGER match_decision_event AFTER UPDATE OF decision, withdrawn_at ON matches
WHEN OLD.decision <> NEW.decision OR OLD.withdrawn_at IS NOT NEW.withdrawn_at
BEGIN
  INSERT INTO match_decision_events (match_id, candidate_id, decision, occurred_at)
    SELECT OLD.id, OLD.candidate_id, CASE WHEN OLD.withdrawn_at IS NOT NULL THEN 'withdrawn' ELSE OLD.decision END,
      COALESCE(OLD.withdrawn_at, OLD.decided_at)
    WHERE OLD.decision IN ('approved', 'declined') AND COALESCE(OLD.withdrawn_at, OLD.decided_at) IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM match_decision_events WHERE match_id = OLD.id);
  INSERT INTO match_decision_events (match_id, candidate_id, decision, occurred_at)
    SELECT NEW.id, NEW.candidate_id, CASE WHEN NEW.withdrawn_at IS NOT NULL THEN 'withdrawn' ELSE NEW.decision END,
      COALESCE(NEW.withdrawn_at, NEW.decided_at)
    WHERE NEW.decision IN ('approved', 'declined') AND COALESCE(NEW.withdrawn_at, NEW.decided_at) IS NOT NULL;
END;

CREATE TABLE candidate_search_preferences (
  candidate_id TEXT PRIMARY KEY NOT NULL REFERENCES candidates(id),
  role_family TEXT NOT NULL DEFAULT '' CHECK (length(role_family) <= 80),
  seniority TEXT NOT NULL DEFAULT '' CHECK (seniority IN ('', 'entry', 'mid', 'senior', 'lead')),
  minimum_annual_pay INTEGER CHECK (
    minimum_annual_pay IS NULL OR (typeof(minimum_annual_pay) = 'integer' AND minimum_annual_pay BETWEEN 1 AND 10000000)
  ),
  currency TEXT NOT NULL DEFAULT '' CHECK (currency IN ('', 'EUR', 'GBP', 'USD', 'CAD', 'AUD', 'INR')),
  keywords TEXT NOT NULL DEFAULT '' CHECK (length(keywords) <= 500),
  weekly_goal INTEGER CHECK (weekly_goal IS NULL OR (typeof(weekly_goal) = 'integer' AND weekly_goal BETWEEN 1 AND 250)),
  CHECK ((minimum_annual_pay IS NULL AND currency = '') OR (minimum_annual_pay IS NOT NULL AND currency <> ''))
);

CREATE TABLE application_permissions (
  candidate_id TEXT PRIMARY KEY REFERENCES candidates(id),
  mode TEXT NOT NULL CHECK (mode IN ('paused','active','withdrawn')),
  revision INTEGER NOT NULL,
  cv_id TEXT NOT NULL,
  profile_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE application_permission_events (
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  revision INTEGER NOT NULL,
  mode TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  PRIMARY KEY (candidate_id, revision)
);
--> statement-breakpoint
CREATE TABLE delegated_work (
  id TEXT PRIMARY KEY,
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  vacancy_key TEXT NOT NULL,
  vacancy_json TEXT NOT NULL,
  state TEXT NOT NULL,
  reason TEXT NOT NULL,
  permission_revision INTEGER NOT NULL,
  next_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  cv_id TEXT,
  cv_hash TEXT,
  cover_text TEXT,
  confirmation TEXT,
  action_url TEXT,
  UNIQUE (candidate_id, vacancy_key)
);
--> statement-breakpoint
CREATE INDEX delegated_work_state ON delegated_work(state, next_at);
--> statement-breakpoint
CREATE TABLE service_mail (
  id TEXT PRIMARY KEY,
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  kind TEXT NOT NULL,
  work_id TEXT,
  next_at TEXT NOT NULL,
  sent_at TEXT,
  attempts INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE INDEX service_mail_pending ON service_mail(sent_at, next_at);
--> statement-breakpoint
CREATE TABLE service_control (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE service_deletion_requests (
  candidate_id TEXT PRIMARY KEY REFERENCES candidates(id),
  requested_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE service_file_deletions (
  file_id TEXT PRIMARY KEY NOT NULL,
  requested_at TEXT NOT NULL
);

CREATE TABLE job_mailboxes (
  candidate_id TEXT PRIMARY KEY REFERENCES candidates(id),
  address TEXT NOT NULL UNIQUE COLLATE NOCASE,
  encrypted_token TEXT NOT NULL,
  connected_at TEXT NOT NULL,
  disconnected_at TEXT
);
--> statement-breakpoint
CREATE TABLE job_mailbox_states (
  state_hash TEXT PRIMARY KEY,
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  verifier TEXT NOT NULL,
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE job_feedback (
  work_id TEXT PRIMARY KEY REFERENCES delegated_work(id) ON DELETE CASCADE,
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  value TEXT NOT NULL CHECK (value IN ('useful','irrelevant','already_applied')),
  at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE job_mail_events (
  work_id TEXT NOT NULL REFERENCES delegated_work(id) ON DELETE CASCADE,
  provider_id TEXT NOT NULL,
  category TEXT NOT NULL,
  received_at TEXT NOT NULL,
  subject TEXT NOT NULL,
  PRIMARY KEY(work_id,provider_id)
);
--> statement-breakpoint
ALTER TABLE delegated_work ADD COLUMN delivery_method TEXT;
--> statement-breakpoint
ALTER TABLE delegated_work ADD COLUMN delivery_thread TEXT;
--> statement-breakpoint
ALTER TABLE delegated_work ADD COLUMN delivery_address TEXT;
--> statement-breakpoint
ALTER TABLE service_mail ADD COLUMN payload_json TEXT;
--> statement-breakpoint
ALTER TABLE public_enquiries ADD COLUMN replied_by TEXT;
--> statement-breakpoint
ALTER TABLE public_enquiries ADD COLUMN replied_at TEXT;
--> statement-breakpoint
ALTER TABLE delegated_work ADD COLUMN delivery_day TEXT;
--> statement-breakpoint
ALTER TABLE booking_mail ADD COLUMN enquiry_kind TEXT NOT NULL DEFAULT 'session';
--> statement-breakpoint
ALTER TABLE booking_mail ADD COLUMN thread_id TEXT;

CREATE TABLE onboarding_drafts (
  candidate_id TEXT PRIMARY KEY REFERENCES candidates(id),
  cv_id TEXT NOT NULL,
  profile_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
ALTER TABLE delegated_work ADD COLUMN send_started_at TEXT;
--> statement-breakpoint
ALTER TABLE delegated_work ADD COLUMN sent_at TEXT;
--> statement-breakpoint
ALTER TABLE delegated_work ADD COLUMN confirmed_at TEXT;
--> statement-breakpoint
ALTER TABLE delegated_work ADD COLUMN cover_hash TEXT;
--> statement-breakpoint
ALTER TABLE job_mail_events ADD COLUMN meeting_json TEXT;
--> statement-breakpoint
CREATE INDEX job_mail_events_category_time ON job_mail_events(category,received_at);

--> statement-breakpoint
CREATE TABLE availability_replies (
  id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL REFERENCES delegated_work(id) ON DELETE CASCADE,
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  revision INTEGER NOT NULL,
  address TEXT NOT NULL,
  reply_to TEXT NOT NULL,
  subject TEXT NOT NULL,
  availability TEXT NOT NULL,
  created_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','checking','sent','manual'))
);
--> statement-breakpoint
ALTER TABLE public_enquiries ADD COLUMN customer_name TEXT;

CREATE TABLE vacancy_send_claims (
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  identity_key TEXT NOT NULL,
  work_id TEXT NOT NULL REFERENCES delegated_work(id) ON DELETE CASCADE,
  PRIMARY KEY(candidate_id, identity_key)
);
--> statement-breakpoint
CREATE INDEX vacancy_send_claims_work ON vacancy_send_claims(work_id);
--> statement-breakpoint
ALTER TABLE job_mail_events ADD COLUMN source_thread TEXT;
--> statement-breakpoint
ALTER TABLE availability_replies ADD COLUMN source_thread TEXT;
--> statement-breakpoint
ALTER TABLE delegated_work ADD COLUMN provider_recruiter TEXT;

--> statement-breakpoint
ALTER TABLE delegated_work ADD COLUMN reply_next_at TEXT;
--> statement-breakpoint
CREATE TABLE recruiter_message_claims (
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  message_id TEXT NOT NULL,
  work_id TEXT NOT NULL REFERENCES delegated_work(id) ON DELETE CASCADE,
  PRIMARY KEY(candidate_id, message_id)
);

--> statement-breakpoint
CREATE TABLE pilot_notice_deliveries (
  id TEXT PRIMARY KEY,
  mail_id TEXT NOT NULL REFERENCES service_mail(id) ON DELETE CASCADE,
  recipient TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  lease TEXT,
  lease_until TEXT,
  sent_at TEXT
);
--> statement-breakpoint
CREATE INDEX pilot_notice_deliveries_pending ON pilot_notice_deliveries(sent_at,lease_until,created_at);

CREATE TABLE account_login_attempts (
  state_hash TEXT PRIMARY KEY NOT NULL,
  verifier TEXT NOT NULL,
  nonce TEXT NOT NULL,
  destination TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX account_login_attempts_expiry ON account_login_attempts(expires_at);
--> statement-breakpoint
CREATE TABLE account_sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX account_sessions_expiry ON account_sessions(expires_at);
--> statement-breakpoint
CREATE INDEX account_sessions_account ON account_sessions(account_id);
