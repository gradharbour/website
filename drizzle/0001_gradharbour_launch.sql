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
