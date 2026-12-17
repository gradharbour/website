-- Proof of sending and answer memory (job engine v2, P2). Adds two tables only; no existing row or column changes.
-- applydesk_proofs: one row per applied role. An application counts as sent with proof only when the page confirmed receipt
-- (thank-you text on the page, the confirmation email in the job mailbox, or a status on the employer's system) and the proof is
-- kept: a screenshot of the confirmation, or the email itself in the job mailbox. Until then the role is "Submitted, not confirmed".
-- The exact CV and letter sent are the application's CV version (application_cv_versions: PDF, Word copy, letter text); their
-- fingerprints at the time of sending are kept here so a later change shows. Deleted with the customer.
CREATE TABLE applydesk_proofs (
  match_id TEXT PRIMARY KEY NOT NULL REFERENCES matches(id),
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  receipt TEXT CHECK (receipt IS NULL OR receipt IN ('thank-you','email','ats-status')),
  receipt_text TEXT CHECK (receipt_text IS NULL OR length(receipt_text) BETWEEN 1 AND 300),
  screenshot_key TEXT CHECK (screenshot_key IS NULL OR screenshot_key LIKE 'applydesk-proof/%'),
  cv_version_id TEXT REFERENCES application_cv_versions(id),
  cv_sha256 TEXT CHECK (cv_sha256 IS NULL OR (length(cv_sha256) = 64 AND cv_sha256 NOT GLOB '*[^0-9a-f]*')),
  docx_sha256 TEXT CHECK (docx_sha256 IS NULL OR (length(docx_sha256) = 64 AND docx_sha256 NOT GLOB '*[^0-9a-f]*')),
  letter_sha256 TEXT CHECK (letter_sha256 IS NULL OR (length(letter_sha256) = 64 AND letter_sha256 NOT GLOB '*[^0-9a-f]*')),
  confirmed_by TEXT CHECK (confirmed_by IS NULL OR length(confirmed_by) BETWEEN 1 AND 200),
  confirmed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX applydesk_proofs_candidate_idx ON applydesk_proofs (candidate_id);
--> statement-breakpoint
-- applydesk_answers: per customer, the exact question text an employer's form asked and the answer a team member approved. The
-- cloud browser reuses an answer only on an exact match of the question, and for a dropdown or radio button only when the approved
-- answer is one of the form's real options. A required question with no approved answer stops the form and goes to Needs a person;
-- it is kept here as 'waiting' for a team member to answer. Nothing is guessed. Deleted with the customer.
CREATE TABLE applydesk_answers (
  id TEXT PRIMARY KEY NOT NULL,
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  question TEXT NOT NULL CHECK (length(question) BETWEEN 1 AND 200),
  kind TEXT NOT NULL CHECK (kind IN ('text','select','radio','checkbox','checkboxes','combobox')),
  options_json TEXT CHECK (options_json IS NULL OR length(options_json) <= 4000),
  answer TEXT CHECK (answer IS NULL OR length(answer) BETWEEN 1 AND 500),
  state TEXT NOT NULL CHECK (state IN ('waiting','approved','retired')),
  asked_match_id TEXT REFERENCES matches(id),
  approved_by TEXT CHECK (approved_by IS NULL OR length(approved_by) BETWEEN 1 AND 200),
  approved_at TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (candidate_id, question)
);
--> statement-breakpoint
CREATE INDEX applydesk_answers_state_idx ON applydesk_answers (state, updated_at);
