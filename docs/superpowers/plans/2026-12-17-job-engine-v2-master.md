# Job engine v2: master plan (split into five sub-plans)

> **For agentic workers:** this file splits the spec into five sub-projects and fixes the contracts between them. Each
> sub-project writes its own detailed plan (writing-plans) from the spec section named below, then executes it with
> subagent-driven-development. Read the spec and this file first.

**Goal:** build everything in the job engine v2 spec, in five independently testable pieces.

**Spec:** `docs/superpowers/specs/2026-12-17-job-engine-v2-design.md` (GradHarbour repo, branch `design/job-engine-v2`,
commit a249527). Approved by Deepak 17 Dec 2026.

## Global Constraints (every sub-plan)

- No CAPTCHA solving, no proxies or fake fingerprints, no sign-in by software, no software applying on LinkedIn, Indeed
  or Glassdoor. Reading public listings to discover roles stays, flagged `board`.
- No email sent by software; no message sent as the customer. The team takes every decision; customer screens are
  read-only apart from the existing "Stop this application".
- GradHarbour: migrations only add (next free number at the time of the PR; 0042 is the latest on 17 Dec); existing D1
  check lists are not widened; every write audited; no customer data, CV, key or token in a repo; release per
  `docs/RELEASE.md`; merge and deploy only on Deepak's written OK; checks run twice (`sh scripts/run-checks.sh .`,
  `cd apply-desk && python -m pytest -q tests`).
- DSM: work in a fresh worktree from `origin/main` (local `main` is diverged with auto-saves); push crawler changes from
  that worktree; never run `publish.py`; `pipeline/jobs.py` stays standard library.
- Scrape Studio: robots.txt obeyed, 429 means back off, no paid lookups in code, no LinkedIn or Glassdoor scraping.
- Requests: at most one per host per second; retries 1 s, 4 s, 15 s; honest user agent.
- Firecrawl: existing key from the environment only; hard cap 3,000 credits a month across both repos, logged per run.
- GDPR / S.I. 336/2011: work addresses only, opt-out line in every draft, permanent do-not-contact list honoured on
  both sides, no personal webmail, no one-person firms.
- Resume rules: truth from `record.md` only; customer CVs minimum 60, target 85; Deepak's own CV 85+.
- Test every feature twice, including failure paths, before saying it works.

## Sub-projects

| # | Sub-project | Repo | Spec sections | Depends on |
|---|---|---|---|---|
| P1 | DSM crawler v2 + Google-style query library | DublinStartupMap | 1, 2 | none (produces the feed) |
| P2 | Apply Desk intake, proof, answer memory, backend sections | GradHarbour | 2 (consumer side), 3, 4, 7 | the feed contract below |
| P3 | Human CV builder | GradHarbour (`apply-desk/applydesk/vendor/`) | 5 | none |
| P4 | Hiring contacts: finder v2 commit, Ops Console to GradHarbour sync, drafts | Scrape Studio, DSM ops-console, GradHarbour | 6 | the contacts contract below |
| P5 | Pricing note | GradHarbour `docs/` | 8 | none |

P2 and P4 both touch GradHarbour `server/` and the staff Apply queue: P4 owns only new files
(`server/applydesk-contacts.mjs`, its migration, its staff section); P2 owns the queue sections and
`server/applydesk-autopilot.mjs`. The one shared file, the staff Apply queue page, is edited by P2 first; P4 adds its
"Hiring contacts" section after P2 merges.

## Contract 1: DSM jobs feed (P1 produces, P2 consumes)

Published at `https://dublinstartupmap.ie/data/jobs-feed.json` (Cloudflare Pages, same deploy as the site).

```json
{
  "schema": 3,
  "generated": "2026-12-17T10:00:00Z",
  "roles": [
    {
      "id": "sha1 of company_domain|ats|ats_job_id",
      "company": "Stripe", "company_domain": "stripe.com",
      "title": "Account Executive", "title_norm": "account executive",
      "url": "https://...", "ats": "greenhouse", "ats_job_id": "123",
      "source": "ats | careers_page | board | google",
      "location_raw": "Dublin, Ireland",
      "location": "dublin | ireland_other | remote_ie | remote_emea | not_ireland",
      "posted_at": "2026-12-16 or null", "first_seen": "2026-12-16T09:00:00Z", "last_seen": "2026-12-17T10:00:00Z",
      "valid_through": "date or null",
      "status": "open | closed", "closed_at": "date or null", "closed_reason": "missing_twice | redirected | closed_text | null",
      "dupe_of": "id or null", "agency": false, "ghost": false
    }
  ]
}
```

- `status.json` (exists) carries `jobs_feed_generated`; P2 treats the feed as stale when it is older than 9 hours and
  falls back to its own readers.
- P2 reads only `status == "open"`, `dupe_of == null` roles; `agency` and `ghost` lower the score, never hide.

## Contract 2: query library (P1 writes the DSM copy, P2 the Apply Desk copy, same behaviour)

`build_queries(role: str, city: str, hours: int) -> list[dict]` returning
`{"q": str, "tbs": "qdr:h" | "qdr:d" | "qdr:w", "group": str}`, each `q` at most 32 words, ATS host groups from spec
section 2. Both copies share one fixture file of expected query strings, kept identical (P2 copies P1's fixture).

## Contract 3: hiring contacts (P4)

- Ops Console pushes to `POST /api/agent/contacts` on GradHarbour (agent key, audited), batch of
  `{email, full_name, title, company, company_domain, kind, verification: "printed|vendor|pattern|unknown", source,
  do_not_contact: bool, opted_out_at}`.
- GradHarbour never stores a contact with `do_not_contact` true; an opt-out recorded in GradHarbour is returned to the
  Ops Console by `GET /api/agent/contacts/optouts?since=` for the Ops Console to honour.

## Backend section names (P2 owns; every sub-plan uses exactly these words)

New in the last hour · Scored · Closed or duplicate · Being prepared · Needs a person · Waiting on customer ·
Submitted, not confirmed · Sent with proof · Hiring contacts

## Order and release

P1, P3, P4 (Scrape Studio + Ops Console parts) and P5 can run at the same time. P2 builds against Contract 1 with a
fixture feed and switches to the live feed once P1 is released. P4's GradHarbour part lands after P2's queue sections
merge. Each PR is small, tested twice, and waits for Deepak's written OK to merge and deploy.
