-- The orders of one role, found at once. The job filter asks for each role whether a person once ordered its CV (roleOut, server/applydesk-autopilot.mjs). Only an index: no row changes, and an older version of the
-- site does not notice it.
CREATE INDEX engine_orders_role ON engine_orders (match_id, kind, state);
