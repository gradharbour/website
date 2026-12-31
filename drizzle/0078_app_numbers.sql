-- The ApplyJet app counts today again and again (server/app-board.mjs). These two let it read the rows of today alone, not the whole table.
-- Only additions, so the Worker that is live while this runs keeps working (docs/DATA-MODEL.md).
CREATE INDEX job_fits_changed ON job_fits (updated_at);
--> statement-breakpoint
CREATE INDEX outreach_mails_sent ON outreach_mails (sent_at) WHERE sent_at IS NOT NULL;
