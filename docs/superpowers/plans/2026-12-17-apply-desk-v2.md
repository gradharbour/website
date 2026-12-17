# Apply Desk v2 (job engine v2, sub-project P2): plan

**Goal:** Apply Desk intake from the DSM jobs feed and Google-style search, a 1 to 5 score with a plain reason, per-company
caps, a staff "Can we apply here?" tool, proof of sending, answer memory, and the nine named sections on the staff Apply queue.

**Spec:** `docs/superpowers/specs/2026-12-17-job-engine-v2-design.md` (branch `design/job-engine-v2`), sections 2 (consumer
side), 3, 4 and 7. **Master plan:** `docs/superpowers/plans/2026-12-17-job-engine-v2-master.md` (Contract 1, Contract 2, the
section names).

## Global Constraints (copied from the master plan; every task)

- No CAPTCHA solving, no proxies or fake fingerprints, no sign-in by software, no software applying on LinkedIn, Indeed or
  Glassdoor (route `job-board`). Reading public listings to discover roles stays.
- No email sent by software; no message sent as the customer. The team takes every decision; customer screens are read-only
  apart from the existing "Stop this application". The cloud run never approves.
- Migrations only add; existing D1 check lists are not widened; every write audited; no customer data, CV, key or token in the
  repo; form boxes carry labels only.
- Requests: at most one per host per second; retries after 1 s, 4 s, 15 s; robots.txt obeyed; honest user agent.
- Firecrawl: key from `FIRECRAWL_API_KEY` only (skip cleanly when absent); hard cap 3,000 credits a month, logged per run.
- Checks run twice, failure paths included: `sh scripts/run-checks.sh .` and `cd apply-desk && python -m pytest -q tests`.

## Pull requests (stacked, merge in this order)

### PR A: intake, scoring, caps, query library, "Can we apply here?"

Python (`apply-desk/`):
1. `applydesk/polite.py`: one GET helper. Per-host gap of 1 s, retries after 1, 4 and 15 s on 429, 5xx and network errors,
   robots.txt first (reuses `sources.robots_allows`), honest user agent. Tests with a fake clock and fake requests.
2. `applydesk/queries.py`: `build_queries(role, city, hours)` per Contract 2 (`{q, tbs, group}`; every `q` at most 32 words;
   ATS host groups split; board exclusions; `intitle`/`inurl:careers`; LinkedIn post X-ray for discovery only). Expected
   strings in `tests/fixtures/queries/expected.json` (to be kept identical with P1's copy).
3. `applydesk/feed.py`: read `https://dublinstartupmap.ie/data/jobs-feed.json` (schema 3) and `status.json`
   (`jobs_feed_generated`). Stale (older than 9 hours), missing, 404 or another schema: `None`, and `find_jobs.py` falls back
   to the #104 readers. Keeps only `status == "open"` and `dupe_of == null`; `agency` and `ghost` travel as flags.
4. `applydesk/search.py`: Firecrawl search per query, a monthly credit ledger (3,000 cap, file outside the repo,
   `APPLYDESK_CREDIT_LEDGER`), still-open check per hit (`stillopen.py`: redirected to the careers home, closed text,
   `validThrough` past, 404/410), dedupe key company domain + normalised title + city. Google-only roles stay in Apply Desk;
   their employers go to `employer_review.csv`.
5. `applydesk/score.py`: 1 to 5 against `record.md` with one plain reason ("Matches 4 of 5 must-haves; no Salesforce");
   agency and ghost lower the score.
6. `find_jobs.py`: feed first, then search, then the #104 readers when the feed is stale or missing; full job text only for
   roles that pass the filters; per-company cap (default 2 open per employer) and pause at an employer with an interview.
7. `push/sync`: the match record carries `score` (staff only) and `reason` (the customer reads it).

Server:
8. Migration `0044_role_scores.sql`: `matches.role_score` (1 to 5), `matches.role_reason` (up to 200 characters). Adds only.
9. `agents.mjs`: store score and reason; `agentQueueRow` drops a role at an employer over the cap or with an interview (closed,
   reason in the note), like the duplicate drop. Staff progress shows the score; the customer's match list shows the reason only.
10. `applydesk-intake.mjs`: `POST /api/staff/apply-queue/route-check` `{url}` -> `{route: portal|account|job-board|closed, why}`.
    robots.txt first, polite retries, https only, no private hosts. Staff page: a "Can we apply here?" box (label only).

### PR B: proof of sending and answer memory

1. Migration `0045_proofs_answers.sql`: `applydesk_proofs` (one per role: receipt kind and text, screenshot key, CV version and
   its hash, letter hash, who and when) and `applydesk_answers` (per customer: exact question, kind, the real options, the
   approved answer, waiting / approved / retired, who approved). Adds only.
2. Proof: the cloud submit and the manual "Add proof" (screenshot upload, receipt kind, receipt text) write `applydesk_proofs`;
   the mail tick adds `email` receipts. Sent with proof = a receipt and (a screenshot, or a receipt email). Every field sent is
   already in `applydesk_form_entries`. Deleted with the customer (rows and screenshot files); in the data export.
3. Answer memory: `applydeskFormPlan` uses an approved answer only on an exact question match; dropdowns and radio buttons pick
   only one of the real options; a required question with no approved answer stops the form (Needs a person) and is saved as
   waiting. Staff "Answers to approve" panel; agents can never approve.

### PR C: sections and docs

1. Queue items get `section` (one of the nine), the list returns section counts and takes `section=`; the staff page shows the
   sections in this exact order: New in the last hour · Scored · Closed or duplicate · Being prepared · Needs a person ·
   Waiting on customer · Submitted, not confirmed · Sent with proof · Hiring contacts (a placeholder link to the contacts page
   P4 builds).
2. Customer dashboard: read-only New / Being prepared / Sent with the role reason. The CV change view is a follow-up (no cheap
   diff source: the base CV is not stored as text next to the tailored version).
3. Docs: `method/dashboard_workflow.md`, `AUTOPILOT.md`, `method/sources.md` use the same names and order.

## Mapping of sections onto existing states (no check list widened)

| Section | Rule |
|---|---|
| New in the last hour | queue `ready-to-decide`, match created in the last 60 minutes |
| Scored | queue `ready-to-decide`, older |
| Closed or duplicate | queue `closed` (the note says why) |
| Being prepared | queue `ready-to-apply` |
| Needs a person | queue `needs-person` |
| Waiting on customer | queue `waiting-customer` |
| Submitted, not confirmed | queue `applied` or `reply` without a confirmed proof |
| Sent with proof | queue `applied` or `reply` with a confirmed proof |
| Hiring contacts | placeholder; P4 fills it |

## Test plan

Python fixtures only (no live site): feed fresh / stale / 404 / bad schema; queries exact strings and the 32-word limit;
polite gaps, retries and robots; still-open cases; dedupe; score and reason; caps and interview pause; credit cap stops search.
Server checks: migration adds only; score and reason stored and hidden from the customer; cap drop; route check answers and
refusals; proof rules; answer memory exact match, real options only, agent cannot approve; sections and counts; deletion.
