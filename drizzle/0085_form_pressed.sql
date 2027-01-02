-- When ApplyJet itself pressed Submit in a form, for a customer whom an owner switched that on for (docs/APPLYJET-WINDOW.md). It does so once for a role.
-- Only an addition, so the Worker that is live while this runs keeps working (docs/DATA-MODEL.md).
ALTER TABLE window_forms ADD COLUMN pressed_at TEXT;
