-- Team roles. The primary owner (GRADHARBOUR_OWNER_EMAIL) grants each teammate one role:
--   admin    : the whole operations dashboard, except team access, permanent deletion and engine switches
--   bookings : website messages and booking enquiries, plus engine status
-- Existing rows keep booking access. Older code reads only `enabled`, so it treats an admin as bookings (less access).
ALTER TABLE booking_access ADD COLUMN role TEXT NOT NULL DEFAULT 'bookings' CHECK (role IN ('bookings', 'admin'));
ALTER TABLE booking_access ADD COLUMN granted_by TEXT;
