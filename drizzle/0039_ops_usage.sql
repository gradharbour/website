-- AI and cloud use per Irish day (audit items 89 and 90; server/founder-ops.mjs, docs/OPERATIONS.md "Founder digest, spend
-- caps and refund checks"). One row per day and kind: 'whatsapp-ai' (Claude answers on WhatsApp) and 'cloud-run' (customer
-- runs the Apply Desk cloud run started). used: how many the cap let through; refused: how many it stopped; tokens: what the
-- AI answers used; cost_cents: spend the cloud run reported. Counts only, no personal data. Adds one table only.
CREATE TABLE ops_usage (
  day TEXT NOT NULL CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  kind TEXT NOT NULL CHECK (kind IN ('whatsapp-ai', 'cloud-run')),
  used INTEGER NOT NULL DEFAULT 0 CHECK (used >= 0),
  refused INTEGER NOT NULL DEFAULT 0 CHECK (refused >= 0),
  tokens INTEGER NOT NULL DEFAULT 0 CHECK (tokens >= 0),
  cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (cost_cents >= 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (day, kind)
);
