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
