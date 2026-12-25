-- The list of runs in Operations > Control. Only two indexes, so the live Worker works before and after it.
-- Reports of the older tool are never deleted and have no run of their own: the newest ones without reading all of them.
CREATE INDEX applydesk_runs_older ON applydesk_runs (started_at, id) WHERE run_id IS NULL;
--> statement-breakpoint
-- The newest failed, stopped or finished runs.
CREATE INDEX engine_runs_state ON engine_runs (state, started_at, id);
