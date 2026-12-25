-- The CV window: the letter as files, the words of a CV line by line, what would raise its score, a link that is only scored, and the page
-- to prepare an interview. Only new tables and one new column, so the live Worker works before and after it.
-- What stands beside a tailored CV. One row for each version, made when the first part of it comes.
CREATE TABLE cv_papers (
  version_id TEXT PRIMARY KEY NOT NULL REFERENCES application_cv_versions(id) ON DELETE CASCADE, -- the CV
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE, -- whose it is
  letter_docx_name TEXT CHECK (letter_docx_name IS NULL OR length(letter_docx_name) <= 200), -- the letter as a Word file, empty when there is none
  letter_docx_bytes INTEGER, -- its size
  letter_docx_sha256 TEXT, -- its fingerprint
  letter_pdf_name TEXT CHECK (letter_pdf_name IS NULL OR length(letter_pdf_name) <= 200), -- the same letter as a PDF
  letter_pdf_bytes INTEGER,
  letter_pdf_sha256 TEXT,
  source_text TEXT CHECK (source_text IS NULL OR length(source_text) <= 30000), -- the words of the CV, one line for each line in it
  gains_json TEXT CHECK (gains_json IS NULL OR (length(gains_json) <= 2000 AND json_valid(gains_json))), -- the first things that would raise the score, with the points
  weak_json TEXT CHECK (weak_json IS NULL OR (length(weak_json) <= 8000 AND json_valid(weak_json))), -- lines that could say more, with a hint
  updated_at TEXT NOT NULL -- last change
);
--> statement-breakpoint
CREATE INDEX cv_papers_candidate ON cv_papers (candidate_id);
--> statement-breakpoint
-- 1: one of many CVs that were asked for in one step. Those count in the limit of the day, a CV asked for by itself does not.
ALTER TABLE engine_orders ADD COLUMN bulk INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
-- What an order says beyond its note, and the answer that is more than a sentence.
CREATE TABLE engine_order_papers (
  order_id INTEGER PRIMARY KEY NOT NULL REFERENCES engine_orders(id) ON DELETE CASCADE, -- the order
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE, -- for whom
  ask_json TEXT CHECK (ask_json IS NULL OR (length(ask_json) <= 60000 AND json_valid(ask_json))), -- the link to score, or the words of the edited CV
  answer_json TEXT CHECK (answer_json IS NULL OR (length(answer_json) <= 12000 AND json_valid(answer_json))) -- the score of the link, or the lines that do not stand in the facts
);
--> statement-breakpoint
CREATE INDEX engine_order_papers_candidate ON engine_order_papers (candidate_id);
--> statement-breakpoint
-- The page to prepare an interview, one for each role. The customer sees it only after the team showed it.
CREATE TABLE interview_pages (
  match_id TEXT PRIMARY KEY NOT NULL REFERENCES matches(id) ON DELETE CASCADE, -- the role
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE, -- whose interview
  page_json TEXT NOT NULL CHECK (length(page_json) <= 20000 AND json_valid(page_json)), -- questions, examples, ask and know, each a text with one point in a line
  version INTEGER NOT NULL DEFAULT 1, -- goes up with every change
  written_at TEXT NOT NULL, -- when the tool wrote it, or when a person began it
  updated_by TEXT, -- email of the team member who changed it last, empty when nobody did
  updated_at TEXT NOT NULL, -- when
  shown_by TEXT, -- email of the team member who shows it to the customer
  shown_at TEXT -- since when, empty while the customer does not see it
);
--> statement-breakpoint
CREATE INDEX interview_pages_candidate ON interview_pages (candidate_id);
