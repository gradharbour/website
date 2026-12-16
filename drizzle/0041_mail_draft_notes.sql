-- Notes on customer email drafts (company audit 16 Dec 2026, items 92 and 93). Adds one column only.
-- note: what the team member should know before sending, for example "AI draft from the knowledge library: <entry titles>.
-- Check every word before you send." or the automation and template a draft came from. Never sent to the customer.
ALTER TABLE mail_drafts ADD COLUMN note TEXT CHECK (note IS NULL OR length(note) <= 300);
