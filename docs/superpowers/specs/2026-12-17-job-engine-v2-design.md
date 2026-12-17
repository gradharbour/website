# Job engine v2, competitor upgrades, human CVs and hiring contacts

Status: draft for Deepak's approval, 17 Dec 2026. Nothing here is built yet.

## Intent

The 16 Dec competitor study (AutoApplier, FastApply, Tsenta, AIHawk) showed that rivals win on volume, fresh jobs and
self-serve buying, and lose on truth, checking and trust. Deepak asked to take all the good ideas, keep every step cleanly
named in the staff backend and the Apply Desk workflow, make CVs that do not look AI-made or carry tool metadata, build
a much better job scraper starting from the Dublin Startup Map (DSM) crawler plus the Google search tricks people teach,
and find HR and hiring-manager emails for the team.

Why: more fresh, real, open Irish roles reach each customer sooner; every application stays true and checked by a
named person; the team can follow up with the hiring contact.

## Goals

1. One job engine with wide Irish coverage, accurate posted dates, a still-open check and cross-source dedupe.
2. Fresh-role speed: new roles at watched employers found within the hour.
3. Each role scored 1 to 5 with a plain reason the customer can read.
4. Proof of every application: confirmed receipt, a screenshot, every field sent.
5. CVs (DOCX and PDF) with no AI tone and no tool or AI metadata, checked by a gate that fails the build otherwise.
6. Hiring contacts (HR, talent, hiring manager) per role, shown to the team only, with an email draft a team member
   reviews and sends by hand.
7. Every one of these steps has a named section in the staff backend and a named step in
   `apply-desk/method/dashboard_workflow.md`.

## Non-goals

- No CAPTCHA solving, no proxies or fake fingerprints, no sign-in by software, no software applying on LinkedIn, Indeed
  or Glassdoor. Reading their public listings to discover roles stays (DSM `indeed.py`, Apply Desk `--linkedin` guest
  search); those roles carry a `board` source flag and are applied to by a team member by hand.
- No email sent by software, and no message sent as the customer.
- No new public pricing or payment flow. "Charge only for sent applications" is written up as a pricing proposal for
  Deepak and Akshay; no code until they agree prices.
- No customer self-serve sign-up in this project.

## Anti-goals (a failure even if it works)

- A CV line, form answer or number that is not in the customer's confirmed record.
- A role applied to after it closed, or twice.
- An email that reaches a private person's personal address, or anyone on the do-not-contact list.
- DSM site regressions: the public map shows fewer or staler jobs than today.

## Constraints

- Apply Desk Global Constraints stand (apply-desk/AUTOPILOT.md): migrations add only; the cloud run never approves;
  no customer data in the repo; every write audited; daily cap 12 per customer; codes never by WhatsApp or chat.
- DSM release rule: crawler changes are pushed from a clean origin/main worktree of the DSM repo; never `publish.py`.
- DSM `pipeline/jobs.py` stays standard-library Python 3.12; the workflow's existing pip installs (pillow, openpyxl,
  python-jobspy) stay as they are.
- Google Custom Search JSON API closes 1 Jan 2027: Google-style queries go through Firecrawl search (`tbs` for time).
- robots.txt obeyed; 429 means back off; one request per host per second at most.
- GDPR and Irish ePrivacy (S.I. 336/2011): work addresses only, one relevant message, an opt-out line, a permanent
  do-not-contact list, no personal webmail, no one-person firms.
- Resume rules: black text, plain words, truth from `record.md` only; Deepak's own CV target stays 85+; customer CVs
  minimum 60, target 85 (PR #98).

## Approaches considered

| Approach | Trade-off | Verdict |
|---|---|---|
| A. DSM crawler becomes the one job engine. It publishes a jobs feed; Apply Desk reads the feed, adds Google search and full job text for shortlisted roles | One crawler to fix and test; DSM gains too. Apply Desk depends on DSM's feed being fresh | **Picked** |
| B. Port all DSM readers into Apply Desk `sources.py` and keep both | No cross-repo dependency; but two copies drift (they already differ today) | Rejected |
| C. Make Scrape Studio the central scraping service for both | Studio already imports DSM readers; adds a third moving part and a local-PC dependency | Rejected |

A was chosen because DSM already covers 11 ATS types, 342 companies, first-seen history and runs three times a day in
the cloud, and Deepak wants the DSM scraper itself to get better. Apply Desk keeps its own readers (from #104) as the
fallback when the feed is stale (older than 9 hours).

## Design

### 1. DSM crawler v2 (repo DublinStartupMap, `pipeline/`)

- Fix: Pinpoint dates (`jobs.py:222` always empty).
- Workday: discover tenants instead of the hand list of 14. From careers pages (`discover_boards.py`) and from
  Firecrawl search `site:myworkdayjobs.com (Dublin OR Ireland)`; store found tenants in `board_map.json`.
- More readers: iCIMS, Taleo, SuccessFactors, JazzHR (applytojob), Rippling, BambooHR, Dover, Wellfound where they
  have a public JSON or XML feed; a careers-page HTML reader (JSON-LD `JobPosting`) for the rest.
- Requests: retries with backoff (1 s, 4 s, 15 s), honest user agent naming the site, per-host rate limit, robots.txt.
- Record per role: posted date as the ATS states it (`posted_at`), `first_seen`, `last_seen`, `valid_through` when given,
  ATS job id, normalised title, location parsed to Dublin / Ireland other / Remote-IE / Remote-EMEA / not Ireland.
- Still-open check: a role missing from its board on two runs, redirected to the careers home, or showing closed text
  is marked `closed` with the date.
- Cross-source dedupe key: company domain + normalised title + city, preferring the employer's ATS over boards and
  agencies; agency reposts (Hays, Morgan McKinley, Sigmar, Cpl, Collins McNicholas, Lincoln and others) kept but flagged.
- Ghost-job flag: reposted 3+ times, or open more than 45 days.
- New companies: Google-style discovery queries (section 2) add employers with Irish roles to a review list; a person
  confirms before they join `seed.tsv`.
- Schedule: hourly for watched employers with recent posts, three times a day for the rest; the existing
  `dsm-refresh-cron` keeps healing skipped runs.
- Output: a versioned public feed `site/data/jobs-feed.json` (schema 3) with the fields above, plus `status.json`
  freshness. The map site keeps reading what it reads today.
- Health page: per-source counts, failures and last good run, shown in the DSM Ops Console.

### 2. Google-style search skill (both repos)

A query library built from the tricks creators teach, run through Firecrawl search with `tbs=qdr:h` or `qdr:d`:
ATS host groups (`site:boards.greenhouse.io OR site:jobs.lever.co …`, split to stay under 32 words), Ireland location
strings, `-site:linkedin.com -site:indeed.com -"easy apply"`, `intitle:` / `inurl:careers`, and LinkedIn post X-ray
(`site:linkedin.com/posts "we're hiring" "{role}" Dublin`) used only to discover employers and roles, never to apply.
Every hit goes through the still-open check and dedupe before it counts. Written as `method/google_search.md` plus a
query builder in code with tests on the generated strings.

### 3. Apply Desk job intake (GradHarbour repo, `apply-desk/`)

- `find_jobs.py` reads the DSM feed first, then Google-style search for the customer's targets, then its own readers
  (#104) when the feed is stale.
- Fetches full job text only for roles that pass the customer's filters.
- Scores each role 1 to 5 against the customer's confirmed record with a one-line reason ("Matches 4 of 5 must-haves;
  no Salesforce"); the reason is shown to the customer, the number to the team.
- Per-company cap (default 2 open applications per employer per customer) and auto-pause at an employer where the
  customer has an interview.
- "Can we apply here?": a staff tool that takes a job link and answers which route it needs (portal, account, job
  board, closed) before any work starts. Staff only: the team takes every decision (Deepak, 17 Dec 2026).

### 4. Apply and proof

- An application counts as sent only when the page confirms receipt (thank-you text, confirmation email in the job
  mailbox, or the ATS status). Until then it stays "Submitted, not confirmed".
- Keep per application: a screenshot of the confirmation, every field and answer sent, the exact CV and letter files.
  Stored per customer, deleted with the customer.
- Answer memory: per customer, exact question text to an answer a team member approved; reused only on an exact match;
  dropdowns pick only from the real options; a required question with no approved answer stops the form and goes to
  Needs a person. Nothing is guessed.

### 5. Human CV builder

- PDF: strip Producer, Creator, Author, dates and XMP after LibreOffice; set Title and Author to the customer only.
- DOCX: keep `docmeta.clean()`; also remove `docProps/custom.xml`, rsid attributes, LibreOffice traces in
  `settings.xml`, and generator comments.
- A metadata gate (`docmeta.check`) that fails the build if any file still names LibreOffice, python-docx, OpenAI,
  Claude, ChatGPT or a tool, or carries an empty-but-present field that reads as generated.
- Tone: extend `humanize_check.py` with the AI-tell patterns (reveal openers "not X, but Y", triples of three, stacked
  clause tails, "leveraged / spearheaded / delve / robust / seamless" and the rest of a maintained list), sentence-length
  spread, and varied bullet openers. Two or three layouts chosen per customer so CVs do not all look alike.
- Score: audit stays 85+ target; the humanise and metadata gates are pass/fail on top.

### 6. Hiring contacts (team only, drafts)

- Source (Deepak, 17 Dec 2026): reuse the DSM Ops Console contacts. A one-way sync copies them from the Ops Console into
  GradHarbour's D1 through a new agent-keyed ingest route, and keeps them in sync; contacts the Ops Console marks
  do-not-contact or opted out are never copied, and an opt-out on either side is honoured on both. Scrape Studio
  finder v2 is committed and keeps feeding the Ops Console, and is also run for employers in customers' roles.
- Link each role to its employer's contacts: HR or talent first, then the hiring manager for that function.
- Verification levels shown as words: printed on their site, vendor verified, pattern guess (MX only), unknown.
- Staff see contacts on the role card and get an email draft written from the customer's record and the role,
  marked as a draft. A team member edits and sends it by hand from a GradHarbour address. Software never sends.
- Do-not-contact list kept forever; opt-out line in every draft; only work addresses at companies, never personal
  webmail, never one-person firms; one message per contact per role.

### 7. Backend sections and workflow names

Staff Apply queue gets these sections. Existing queue states stay as they are (D1 check lists cannot be widened without
a table rebuild); the new sections come from new columns or tables, added by migration only:

| Section | Holds |
|---|---|
| New in the last hour | Roles found in the last 60 minutes |
| Scored | Roles with a 1 to 5 score and reason, waiting for the team's decision |
| Closed or duplicate | Roles dropped by the still-open check, dedupe or ghost flag, with the reason |
| Being prepared | CV and letter being built and checked |
| Needs a person | CAPTCHA, sign-in, account, code, job board, or a missing approved answer |
| Waiting on customer | Something only the customer can give |
| Submitted, not confirmed | Sent, no receipt yet |
| Sent with proof | Confirmed receipt, screenshot and fields stored |
| Hiring contacts | Contacts and drafts for sent roles |

`dashboard_workflow.md` lists the same names as steps, in the same order, so staff, the cloud run and the docs use
one vocabulary. The team takes every decision (which roles, which CV, whether to apply, contacts, drafts). The customer
dashboard is read-only for these steps: plain versions New, Being prepared, Sent, with the CV change view and the role
reason, and the existing "Stop this application" as the customer's only action.

### 8. Pricing proposal (no code)

A one-page note for Deepak and Akshay: per-sent-application pricing with automatic credit for failures, against
today's quote-after-call; how it fits the Interview Guarantee.

## Test plan

- Every reader and the query builder: fixture tests, run twice; failure paths (403, 429, timeout, empty board).
- Still-open check and dedupe: fixtures with closed, redirected, duplicate and agency roles.
- Metadata gate: fails on a file made by plain LibreOffice; passes after cleaning; checked with an independent reader.
- Proof: a role without a receipt never shows as Sent with proof.
- DSM: a full local crawl before and after; job count and freshness must not drop; the live site checked after deploy.

## Left to the builder

File layout inside each repo, exact field names, the AI-tell word list contents, the HTML reader's selectors, and the
order of PRs, as long as each PR is small, tested twice and released per docs/RELEASE.md (GradHarbour) or the DSM
push rule.

## Calls made by the designer (Deepak can overturn any)

- Watched employers = any employer with a role first seen in the last 14 days, or named in an active customer's targets.
  A separate light GitHub workflow refreshes only those every hour and writes only the feed (no site build, no commit
  to `main`); the full crawl stays at 05:30, 11:30, 17:30 UTC.
- Apply Desk intake runs hourly through the existing cloud routine set to `0 * * * *` (Deepak sets this in the routine
  settings, outside the repo).
- Firecrawl: the existing key, a hard cap of 3,000 credits a month across both repos, logged per run; discovery stops for
  the month at the cap.
- The "no regression" check counts open roles at the source before dedupe and closed-marking. The public count may drop
  only by roles marked closed or duplicate, each with its reason logged.
- Roles found only by Google search stay inside Apply Desk; their employers go to a review list, and join `seed.tsv`
  and the public map only after a person confirms them.

## Open questions for Deepak

- Pricing (section 8) waits for Deepak and Akshay.
