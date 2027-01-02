-- The team puts the roles of a customer in an order of its own (docs/APPLYJET-APP.md, "An order of your own").
-- Only additions, so the Worker that is live while this runs keeps working (docs/DATA-MODEL.md).

-- The place somebody gave to this role by hand, from 1. These go first, in this order. Empty: nobody did, and the best goes first.
ALTER TABLE applydesk_queue ADD COLUMN own_order INTEGER CHECK (own_order IS NULL OR own_order > 0);
-- The same for a job that is only suggested. It takes its place along when it comes on the list.
ALTER TABLE job_fits ADD COLUMN own_order INTEGER CHECK (own_order IS NULL OR own_order > 0);
