-- Email log-in next to Google (server/account-email.mjs). A 6-digit code goes to the person's email and signs them in once.
-- Only an HMAC of the code is kept. A code works for 10 minutes and 5 tries, and only in the browser that asked for it:
-- token_hash is the hash of a __Host- cookie. Rows stay for a day so the per-email limits can count them.
CREATE TABLE account_email_codes (
  token_hash TEXT PRIMARY KEY NOT NULL,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX account_email_codes_email ON account_email_codes(email, created_at);
--> statement-breakpoint
CREATE INDEX account_email_codes_created ON account_email_codes(created_at);
