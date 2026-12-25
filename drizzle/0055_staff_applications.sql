-- The access "Applications" for a teammate who only applies. One new column with a default and a trigger, so the Worker that is live while this runs
-- keeps working (docs/DATA-MODEL.md, docs/SECURITY.md). The role stays 'bookings' beside it: a Worker that does not know the column reads
-- that word and never the word 'admin'.
ALTER TABLE booking_access ADD COLUMN access TEXT NOT NULL DEFAULT '' CHECK (access IN ('', 'applications')); -- empty: what role says
-- Somebody who becomes an admin, also through an older Worker, leaves "Applications" behind.
CREATE TRIGGER booking_access_admin AFTER UPDATE OF role ON booking_access WHEN NEW.role = 'admin' AND NEW.access <> '' BEGIN
  UPDATE booking_access SET access = '' WHERE email = NEW.email;
END;
