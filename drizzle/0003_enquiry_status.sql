ALTER TABLE public_enquiries ADD COLUMN workflow_status TEXT NOT NULL DEFAULT 'new'
  CHECK (workflow_status IN ('new', 'replied', 'closed'));
--> statement-breakpoint
CREATE INDEX public_enquiries_workflow ON public_enquiries(workflow_status, created_at DESC, id);
