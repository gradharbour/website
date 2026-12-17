# Job sources and how to crawl them

Ported from the job-hunt method (job-hunt-cloud/docs/sources.md). Searches are aimed with the customer's own `profile.md`
(targets, locations, seniority, languages). Nothing here signs in anywhere.

| Source | Best method | Fallback | Notes |
|---|---|---|---|
| LinkedIn | `python applydesk/vendor/firecrawl.py search 'site:ie.linkedin.com/jobs/view "<target role>" <city>' --tbs qdr:w` | `applydesk/vendor/linkedin_scan.py` (guest API, home connection only) | Firecrawl refuses to scrape linkedin.com, but its search returns job URLs, titles and snippets. The guest API is blocked in cloud sandboxes (proxy 403). A LinkedIn listing is a job-board route: find the employer's own posting when there is one. |
| Indeed | Indeed connector: `search_jobs` (country code, location from `profile.md`), `get_job_details` | Firecrawl search `site:ie.indeed.com <keyword> <city>` | Indeed Apply is a job-board route (`job-board`): a team member signs in by hand to the customer's own account (audited vault reveal) and applies by hand. Software never applies there. |
| Greenhouse | `find_jobs.py` (boards-api.greenhouse.io/v1/boards/<slug>/jobs?content=true) | Firecrawl search `site:job-boards.greenhouse.io <city> "<keyword>"` + scrape | The direct API is blocked in some cloud sandboxes. |
| Ashby | `find_jobs.py` (api.ashbyhq.com/posting-api/job-board/<slug>) | Firecrawl search `site:jobs.ashbyhq.com <city>` | |
| Lever | `find_jobs.py` (api.lever.co/v0/postings/<slug>?mode=json) | Firecrawl search `site:jobs.lever.co <city>` | |
| Workday | `find_jobs.py` (the careers site's own public list, `POST <tenant>.<wdN>.myworkdayjobs.com/wday/cxs/<tenant>/<site>/jobs`, then each Irish role's page) | Firecrawl search `site:myworkdayjobs.com <city> <keyword>` | Applying needs an account per employer: route `account`, a team member does that step. Board name `workday:<tenant>.<wdN>/<site>`. |
| Workable | `find_jobs.py` (apply.workable.com/api/v1/widget/accounts/<slug>?details=true) | Firecrawl search `site:apply.workable.com <city>` | The employer's own public careers widget feed. |
| Personio | `find_jobs.py` (<slug>.jobs.personio.de/xml?language=en) | Employer careers page | The employer's own public XML job feed. Roles in an Irish office only. |
| Local job sites | Firecrawl search `site:<site> <keyword> <city>` + scrape | | Many recruiter agencies: check the real employer. |
| Career pages | Firecrawl search `"<Employer>" careers <city> <keyword>` + scrape | | Top employer list in `applydesk/vendor/companies.py`. |

## Intake order (job engine v2, 17 Dec 2026)
`find_jobs.py` gathers roles in this order; each new role lands in New in the last hour on the staff Apply queue, then
Scored (sections in order: New in the last hour · Scored · Closed or duplicate · Being prepared · Needs a person ·
Waiting on customer · Submitted, not confirmed · Sent with proof · Hiring contacts).
1. Dublin Startup Map feed (`https://dublinstartupmap.ie/data/jobs-feed.json`): only roles with `status` "open" and no
   `dupe_of`. The feed is stale when `status.json` `jobs_feed_generated` is older than 9 hours; then, or when the feed
   is missing (404), the boards above are read instead.
2. Job-alert emails saved in the customer's `alerts/` folder (LinkedIn, Indeed, Glassdoor, IrishJobs, Jobs.ie): read,
   then moved to `alerts/read/`. Ported from the li-job-sniper alert reader.
3. Google-style search through Firecrawl (`applydesk/queries.py` `build_queries(role, city, hours)`), only when
   `FIRECRAWL_API_KEY` is set, at most 3,000 credits a month. Roles found only this way stay inside Apply Desk; their
   employers go to `employer_review.csv` for a person to check.
Every hit is checked still open before it is kept. Duplicates are dropped by company domain, normalised title and
city. The full advert is read only for roles that pass the filters. Each kept role gets a score of 1 to 5 against the
confirmed `record.md` with a one-line plain reason; agency and ghost postings score lower.

## Rules for every feed (audit item 44)
- Ireland only: a role is kept when its place, an extra place or its country names Ireland or an Irish county or town
  (`sources.in_ireland`).
- robots.txt first: Workday, Workable and Personio feeds are read only when the host's robots.txt allows the address
  (read once per run; no robots.txt means no rules; any other error means the board is skipped). One second between
  requests to one feed, and at most 25 Workday role pages per board.
- Public feeds only: never a login, a proxy, a CAPTCHA or any way around bot checks.
- The employers in `applydesk/vendor/companies.py` (WORKDAY, WORKABLE, PERSONIO) were checked on 16 Dec 2026 to list
  roles in Ireland.

Left out, and why (16 Dec 2026):
- SmartRecruiters: the public posting API's robots.txt (api.smartrecruiters.com) disallows every crawler but LinkedIn's.
- IrishJobs and Jobs.ie (StepStone): no public feed, and their terms forbid using their content in a competing service.
  Use their job-alert emails or the employer's own site instead.
- publicjobs.ie: no public feed, and its roles are applied for through a publicjobs account.

## Environments
- Home computer: every method works.
- Cloud routine: direct HTTP to linkedin.com and some ATS APIs is blocked by the sandbox proxy. Use the Firecrawl and
  Indeed connectors instead.

## Firecrawl REST API (used by `applydesk/vendor/firecrawl.py`)
- Search: `POST https://api.firecrawl.dev/v2/search` body `{"query": "...", "limit": 20, "sources": ["web"], "tbs": "qdr:w"}`
  returns `data.web[] = {url, title, description}`. About 2 credits per call.
- Scrape: `POST https://api.firecrawl.dev/v2/scrape` body `{"url": "...", "formats": ["markdown"], "onlyMainContent": true}`
  returns `data.markdown`. About 1 credit.
- Header: `Authorization: Bearer $FIRECRAWL_API_KEY`. The key lives in the environment, never in a file in the repo or in
  a customer folder.
