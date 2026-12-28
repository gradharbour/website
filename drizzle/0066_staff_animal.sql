-- The animal a teammate chose as their picture in Operations. One new column that may be empty, so the Worker that is live while
-- this runs keeps working (docs/DATA-MODEL.md, docs/CRM.md).
ALTER TABLE staff_people ADD COLUMN animal TEXT CHECK (animal IS NULL OR length(animal) BETWEEN 1 AND 20); -- its name in dist/staff-animals.js, empty: the first letters of the name
