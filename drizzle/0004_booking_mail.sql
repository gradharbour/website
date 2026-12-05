CREATE TABLE booking_mail (
  id TEXT PRIMARY KEY,
  enquiry_id TEXT NOT NULL REFERENCES public_enquiries(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('customer', 'staff')),
  created_at TEXT NOT NULL,
  lease_id TEXT,
  lease_until TEXT,
  sent_at TEXT,
  UNIQUE (enquiry_id, kind)
);
--> statement-breakpoint
CREATE INDEX booking_mail_pending ON booking_mail(sent_at, created_at, lease_until);
