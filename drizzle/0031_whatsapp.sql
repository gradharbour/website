-- WhatsApp chats with the company number (server/whatsapp.mjs, docs/WHATSAPP.md): one row per person who writes, and
-- every message in and out. state: 'bot' (the automatic assistant answers from the knowledge library), 'waiting' (handed
-- to the team, nobody has taken it yet), 'human' (a teammate has it), 'closed'. Adds tables and indexes only.
CREATE TABLE wa_chats (
  id TEXT PRIMARY KEY NOT NULL,
  wa_id TEXT NOT NULL UNIQUE CHECK (length(wa_id) BETWEEN 8 AND 15 AND wa_id NOT GLOB '*[^0-9]*' AND wa_id NOT GLOB '0*'),
  name TEXT NOT NULL DEFAULT '' CHECK (length(name) <= 120),
  state TEXT NOT NULL DEFAULT 'bot' CHECK (state IN ('bot', 'waiting', 'human', 'closed')),
  assigned_to TEXT CHECK (assigned_to IS NULL OR length(assigned_to) <= 254),
  handoff_reason TEXT NOT NULL DEFAULT '' CHECK (length(handoff_reason) <= 200),
  handoff_at TEXT,
  last_in_at TEXT,
  greeted INTEGER NOT NULL DEFAULT 0 CHECK (greeted IN (0, 1)),
  opted_out INTEGER NOT NULL DEFAULT 0 CHECK (opted_out IN (0, 1)),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX wa_chats_state ON wa_chats (state, updated_at);
--> statement-breakpoint
CREATE TABLE wa_messages (
  id TEXT PRIMARY KEY NOT NULL,
  chat_id TEXT NOT NULL REFERENCES wa_chats(id) ON DELETE CASCADE,
  wa_message_id TEXT UNIQUE CHECK (wa_message_id IS NULL OR length(wa_message_id) <= 200),
  direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  author TEXT NOT NULL CHECK (length(author) BETWEEN 1 AND 254),
  body TEXT NOT NULL CHECK (length(body) <= 4096),
  status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'sent', 'delivered', 'read', 'failed', 'not-sent')),
  error TEXT CHECK (error IS NULL OR length(error) <= 300),
  kb_entry TEXT CHECK (kb_entry IS NULL OR length(kb_entry) <= 60),
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX wa_messages_chat ON wa_messages (chat_id, created_at);
