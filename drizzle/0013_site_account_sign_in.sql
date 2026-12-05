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
