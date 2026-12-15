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
| Workday | Firecrawl search `site:myworkdayjobs.com <city> <keyword>` | Employer careers page | Workday needs an account per employer: route `account`, a team member does that step. |
| Local job sites | Firecrawl search `site:<site> <keyword> <city>` + scrape | | Many recruiter agencies: check the real employer. |
| Career pages | Firecrawl search `"<Employer>" careers <city> <keyword>` + scrape | | Top employer list in `applydesk/vendor/companies.py`. |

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
