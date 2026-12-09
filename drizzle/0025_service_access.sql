-- Paid services a customer has access to, given and removed by a GradHarbour owner in Operations.
-- One row per purchase. Access runs from the purchase date to the end of the expiry date (Irish dates). Removing access
-- keeps the row, with who removed it and when, so the customer and the team still see the history.
-- Service keys are checked in server/service-access.mjs, so a new service needs no migration.
CREATE TABLE customer_services (
  id TEXT PRIMARY KEY NOT NULL,
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  service TEXT NOT NULL CHECK (length(service) BETWEEN 1 AND 40),
  purchased_on TEXT NOT NULL CHECK (purchased_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  expires_on TEXT NOT NULL CHECK (expires_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND expires_on >= purchased_on),
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  granted_by TEXT NOT NULL,
  granted_at TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  removed_by TEXT,
  removed_at TEXT,
  CHECK ((removed_by IS NULL) = (removed_at IS NULL))
);
--> statement-breakpoint
CREATE INDEX customer_services_candidate ON customer_services(candidate_id, service);
--> statement-breakpoint
CREATE INDEX customer_services_expiry ON customer_services(removed_at, expires_on);
