-- Email accounts with a password (server/account-email.mjs). The 6-digit code from 0020 now confirms the email when an
-- account is made or its password is reset: the code row also holds what the code is for, the name, and the new
-- password, already hashed, until the code is right.
ALTER TABLE account_email_codes ADD COLUMN purpose TEXT NOT NULL DEFAULT 'create';
--> statement-breakpoint
ALTER TABLE account_email_codes ADD COLUMN name TEXT;
--> statement-breakpoint
ALTER TABLE account_email_codes ADD COLUMN password_hash TEXT;
--> statement-breakpoint
-- One row per email account. password_hash is PBKDF2-SHA256 with a random salt, sealed with HMAC-SHA256 under the
-- GRADHARBOUR_PASSWORD_KEY secret: 'pbkdf2-sha256$<rounds>$<salt>$<sealed hash>'. The password itself is never stored.
CREATE TABLE account_passwords (
  email TEXT PRIMARY KEY NOT NULL,
  name TEXT,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
-- Wrong passwords in a row for any email typed, account or not, so the 15-minute pause after 5 shows nothing about
-- which emails have accounts. Rows go a day after their last wrong try.
CREATE TABLE account_password_failures (
  email TEXT PRIMARY KEY NOT NULL,
  failures INTEGER NOT NULL DEFAULT 0,
  paused_until TEXT,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX account_password_failures_updated ON account_password_failures(updated_at);
