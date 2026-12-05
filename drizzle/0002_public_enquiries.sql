CREATE TABLE public_enquiries (
  id TEXT PRIMARY KEY,
  reply_email TEXT,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX public_enquiries_created ON public_enquiries(created_at DESC, id);
