-- A form that waits for a person: every owner and admin hears of it by email, and on Telegram who connected it (docs/APPLYJET-WINDOW.md, "Alerts").
-- Only additions, so the Worker that is live while this runs keeps working (docs/DATA-MODEL.md).

-- When the team got an email about this state of the form. Empty: not yet.
ALTER TABLE window_forms ADD COLUMN mailed_at TEXT;
--> statement-breakpoint
-- How a teammate hears that a form waits, and of what. One row for each person; no row: everything, by email, and Telegram not connected.
CREATE TABLE staff_alerts (
  email TEXT PRIMARY KEY NOT NULL,
  mail INTEGER NOT NULL DEFAULT 1 CHECK (mail IN (0, 1)),
  -- The day (UTC) of the last email and how many went on it: there is a most for each day.
  mail_day TEXT,
  mails INTEGER NOT NULL DEFAULT 0,
  -- What they want to hear of, whatever the way: a step that only a person does (a human check, a log-in, a code), a question, a form that is ready to submit.
  hear_check INTEGER NOT NULL DEFAULT 1 CHECK (hear_check IN (0, 1)),
  hear_question INTEGER NOT NULL DEFAULT 1 CHECK (hear_question IN (0, 1)),
  hear_ready INTEGER NOT NULL DEFAULT 1 CHECK (hear_ready IN (0, 1)),
  -- Their chat with our bot. Empty: not connected.
  telegram_chat TEXT CHECK (telegram_chat IS NULL OR length(telegram_chat) <= 20),
  telegram_name TEXT,
  telegram_since TEXT,
  -- The fingerprint of the code in the link that connects the chat, good for a quarter of an hour and once.
  telegram_code TEXT UNIQUE,
  telegram_code_at TEXT
);
