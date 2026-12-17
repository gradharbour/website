-- Job engine v2, Apply Desk intake (P2): each role's score from 1 to 5 and its one plain reason. Adds two nullable columns only.
-- matches.role_score is for the team only; matches.role_reason is the line the customer reads ("Matches 4 of 5 must-haves; no Salesforce").
ALTER TABLE matches ADD COLUMN role_score INTEGER CHECK (role_score IS NULL OR role_score BETWEEN 1 AND 5);
--> statement-breakpoint
ALTER TABLE matches ADD COLUMN role_reason TEXT CHECK (role_reason IS NULL OR length(role_reason) BETWEEN 1 AND 200);
