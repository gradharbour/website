-- Scrape Studio and Operations (23 Dec 2026, docs/SCRAPE-STUDIO.md). Adds two tables, one column and two indexes only.
-- Jobs found on employers' own sites, for the team and for the agents that prepare applications. No customer data: a job is
-- a line in a list, never a match, until a team member or an agent puts it on a customer's list. No advert text is kept.
CREATE TABLE job_finds (
  id INTEGER PRIMARY KEY NOT NULL,
  -- The advert's address as jobs are compared (agentUrlKey): one advert, one row, whoever sent it.
  link TEXT NOT NULL UNIQUE CHECK (length(link) BETWEEN 8 AND 2000),
  studio_id TEXT NOT NULL CHECK (length(studio_id) BETWEEN 1 AND 120),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  company TEXT NOT NULL CHECK (length(company) BETWEEN 1 AND 160),
  company_site TEXT CHECK (company_site IS NULL OR length(company_site) BETWEEN 3 AND 253),
  place TEXT,
  mode TEXT,
  type TEXT,
  pay TEXT,
  department TEXT,
  url TEXT NOT NULL CHECK (length(url) BETWEEN 8 AND 2000),
  apply_url TEXT,
  posted_on TEXT,
  valid_until TEXT,
  found_on TEXT,
  system TEXT,
  agency INTEGER NOT NULL DEFAULT 0 CHECK (agency IN (0,1)),
  -- The day the advert was posted or, when it does not say, the day it was first seen: the newest come first.
  fresh_on TEXT NOT NULL,
  checked_at TEXT,
  -- The title, and the company, department and place, as they are searched: small letters, no accents, one space around each word.
  title_words TEXT NOT NULL,
  more_words TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed','dropped')),
  closed_at TEXT,
  closed_reason TEXT,
  sent_by TEXT NOT NULL,
  received_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  -- When the last whole list that named this job was started (a post with "full").
  listed_at TEXT
);
--> statement-breakpoint
CREATE INDEX job_finds_status_idx ON job_finds (status, fresh_on);
--> statement-breakpoint
CREATE INDEX job_finds_updated_idx ON job_finds (updated_at, id);
--> statement-breakpoint
CREATE INDEX job_finds_site_idx ON job_finds (company_site);
--> statement-breakpoint
-- What the team asks Scrape Studio for. It runs on the team's own computer and cannot be called, so it fetches these.
CREATE TABLE scrape_requests (
  id INTEGER PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('project','employer','search','contacts')),
  value TEXT NOT NULL DEFAULT '' CHECK (length(value) <= 200),
  place TEXT NOT NULL DEFAULT '' CHECK (length(place) <= 80),
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting','taken','done','failed','cancelled')),
  message TEXT CHECK (message IS NULL OR length(message) <= 300),
  found INTEGER,
  asked_by TEXT NOT NULL,
  asked_at TEXT NOT NULL,
  taken_at TEXT,
  done_at TEXT
);
--> statement-breakpoint
CREATE INDEX scrape_requests_state_idx ON scrape_requests (state, id);
--> statement-breakpoint
-- What a key opens: 'all' (an agent that works for customers) or 'scraper' (jobs, requests and hiring contacts, no customer).
ALTER TABLE agent_keys ADD COLUMN scope TEXT NOT NULL DEFAULT 'all' CHECK (scope IN ('all','scraper'));
--> statement-breakpoint
-- A job found and the roles made from it are joined by the advert's address.
CREATE INDEX matches_url_idx ON matches (url);
