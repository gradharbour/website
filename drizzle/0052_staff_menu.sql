-- The order in which a teammate has put the pages of the Operations menu. One new column that may be empty, so the Worker that is live while
-- this runs keeps working (docs/DATA-MODEL.md, docs/OPERATIONS.md).
ALTER TABLE staff_people ADD COLUMN menu TEXT CHECK (menu IS NULL OR length(menu) BETWEEN 1 AND 400); -- the names of the pages with commas between them, empty: the standard order
