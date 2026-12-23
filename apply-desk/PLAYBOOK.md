# GradHarbour job application playbook (A to Z)

**Who reads this:** every person and every AI (Claude, ChatGPT, Codex or any other) before applying for jobs for a
GradHarbour customer. When someone says "apply for jobs for <customer>", read this file first, then follow it from
step A to step Z. Do not skip a step because the request was short.

**How it changes:** a founder (Akshay or Deepak) or Akash says "change the rule about X". The AI working for them edits
this file on a short branch, opens a pull request, merges it when the checks pass, and adds a line to the change log at
the bottom. Customers' personal details never go in this file; they stay in the customer's private client folder.

The tool steps (scripts, tailoring checks, sync) are in `apply-desk/CLAUDE.md` and `apply-desk/README.md`. This file
says *what* to do and *in what order*; those files say *how the scripts work*. If the two disagree, this file wins for
applying, and the "never do" list in `apply-desk/README.md` wins over both.

---

## A. Before you start

1. Read the customer's client folder (`apply-desk/clients/<client-id>/`): `profile.md`, `record.md`, `answers.md`,
   `status.csv`. If the folder does not exist, run `new_client.py` and fill it from the customer's GradHarbour profile
   and their own CV. Never invent a fact.
2. Confirm from `profile.md`:
   - target roles (job titles and close variants),
   - locations they accept (country, city or county, remote, hybrid),
   - their permission to work in each of those countries (type and end date) and whether they will need sponsorship,
   - salary expectation and current pay, notice period, earliest start date,
   - daily target (how many applications), and any companies they do not want.
3. Read `status.csv`. Every job there is already handled: never apply twice to the same job, even when it is
   posted on a second site or by a second agency.
4. Check the live switch: `GRADHARBOUR_SUBMISSIONS_ENABLED` stays `false` unless a founder approved real submissions in
   writing. Applying by hand in the customer's own browser for a customer who asked for it is allowed; record it with
   `self-applied` (step R).
5. Start a run report (step Z) before searching, and fill it as you go.

## B. Where to search (all of them, every run)

Search **every** source below, newest first, for the customer's target titles. Use several keyword sets per source
(for a QA customer: `QA`, `tester`, `test engineer`, `test automation`, `SDET`, `test analyst`, `quality assurance`,
and tool names such as `Selenium`, `Playwright`, `Cypress`, `REST Assured`, `API testing`). Write every source you
checked, and how many new jobs it gave, in the run report. "Searched LinkedIn only" is not a finished search.

Status: **Tested** = used in a real run and the notes are true. **To test** = not yet used; note what happens.

### B1. Job boards
| Source | Search link (examples for Ireland; use the customer's places) | Notes | Status |
|---|---|---|---|
| LinkedIn, Easy Apply | `https://www.linkedin.com/jobs/search-results/?keywords=<words>&geoId=104738515&f_AL=true` | Fastest. Applies with the CV saved on the customer's LinkedIn. Many forms add screening questions and a cover letter. | Tested |
| LinkedIn, all jobs (last 14 days) | same link without `f_AL=true`, plus `&f_TPR=r1209600` | "Apply on company website" jobs. Open each one and see which site it goes to (step D). | Tested |
| IrishJobs.ie | `https://www.irishjobs.ie/jobs/<keyword-with-dashes>` (e.g. `/jobs/qa-tester`, `/jobs/test-automation`, `/jobs/software-tester`) | An Akamai check runs for a few seconds and then passes by itself. Applying needs an IrishJobs account (the customer signs in). Many jobs repeat LinkedIn. | Tested |
| Jobs.ie | `https://www.jobs.ie` search | Same owner as IrishJobs; check for extra listings. | To test |
| Indeed Ireland | `https://ie.indeed.com/jobs?q=<words>&l=Ireland&fromage=30&sort=date` | Shows a "verify you are human" check. An AI must not solve it: the customer or team member passes it, then the AI reads the results. | Tested (blocked by check) |
| Google Jobs | Google search `<title> jobs Ireland` → "Jobs" panel | Collects listings from many sites, including small employers. | To test |
| Glassdoor, Jobted, Recruit.net | site search | Mostly repeats; use to catch missing employers. | To test |
| Firecrawl job search (`jobs_search`) | tool | Wide web index. Costs credits: use once per run, not per keyword. | Tested |

### B2. Recruitment agencies (search their own sites, not only their LinkedIn posts)
| Agency | Where | Notes | Status |
|---|---|---|---|
| Cpl | `https://www.cpl.com/jobs?jobs.q=<word>` (the `keywords=` link is ignored) | Own form, no account: Apply Now opens a frame; open the frame's own address (`cpladmin.my.site.com/perFORM/...`) and fill it there. Asks work authorisation, notice period, CV, adjustments, consent. Cpl also posts for Covalen. | Tested |
| Morgan McKinley | `https://www.morganmckinley.com/ie/jobs` | Mostly pharma, finance and engineering; the `query=` link and the search box did not filter in testing. Read the Technology list instead. | Tested (hard to filter) |
| Hays Ireland | `https://www.hays.ie` | | To test |
| Sigmar Recruitment | `https://www.sigmarrecruitment.com/jobs` | | To test |
| Harvey Nash Ireland | `https://www.harveynash.ie` | | To test |
| Reperio Human Capital | `https://www.reperio-hc.com` | Also on IrishJobs. | To test |
| FRS Recruitment | `https://www.frsrecruitment.com` | | To test |
| Collins McNicholas | `https://www.collinsmcnicholas.ie` | | To test |
| Lincoln Recruitment | `https://www.lincolnrecruitment.ie` | | To test |
| Stelfox | `https://www.stelfox.com` | | To test |
| Brightwater | `https://www.brightwater.ie` | Also on LinkedIn Easy Apply. | To test |
| Realtime Recruitment | `https://www.realtime-recruitment.ie` | Also on LinkedIn Easy Apply. | To test |
| Oxford Global Resources, Experis, G MASS, Thomson Keene, Wallace Myers, ICDS, IT Search, E-Frontiers, Life Science Recruitment, Project Management Ltd (PM Group), Pinnacle | LinkedIn / IrishJobs | Seen on boards; add their own sites here once tested. | Partly tested |

### B3. Company career pages (direct employers)
Check the careers page of every employer below that hires the customer's kind of role. Add new employers to this list
whenever a run finds one.

- **Tech / SaaS (Dublin, Cork, Galway, Limerick):** Kaseya, Workhuman, Fenergo, Intercom, Stripe, Wayflyer, Flipdish,
  Tines, Version 1, TEKenable, AQMetrics, Prudentia Sciences, Vantage, Mifinity, Covalen, Sabeo, Aurora Networks,
  Anduril, Dow Jones, SiriusXM, MongoDB, Salesforce, Workday, HubSpot, Zendesk, Qualtrics, Squarespace, Etsy, ServiceNow,
  Analog Devices, Aptiv, Ericsson, Apple (Cork), Amazon, Google, Meta, Microsoft, LinkedIn, TikTok.
- **Finance / insurance:** Fiserv, State Street, Mastercard, Fidelity, Citi, J.P. Morgan, Bank of America, Bank of
  Ireland, AIB, PTSB, Unum, Ayvens, Marsh, Flutter / Paddy Power, Susquehanna.
- **Consulting / services:** Accenture, Deloitte, EY, PwC, KPMG, Cognizant, Expleo, PA Consulting, McKesson.
- **Med-tech / devices (software test roles only):** BD, Stryker, Medtronic, Boston Scientific, Abbott.

### B4. How each site lets you apply
Open the apply page and note the system (shown in the address bar or page footer):
- **No account needed (an AI can apply):** LinkedIn Easy Apply, Greenhouse, Lever, Ashby, Workable, SmartRecruiters,
  Recruitee, Teamtailor, Personio, BambooHR (often has reCAPTCHA), agency forms such as Cpl.
- **Account needed (customer signs in, then the AI fills the rest):** Workday (`myworkdayjobs`), Taleo, SuccessFactors,
  CoreHR, iCIMS, IrishJobs, Indeed apply, Oracle Cloud.

### B5. Fast check of many company boards at once
Most tech employers publish their job list openly. In the browser, open the board's own API address once, then run a
script on that page that reads many companies and keeps only matching titles in the customer's places:
- Greenhouse: `https://boards-api.greenhouse.io/v1/boards/<company>/jobs`
- Lever: `https://api.lever.co/v0/postings/<company>?mode=json`
- Ashby: `https://api.ashbyhq.com/posting-api/job-board/<company>`
- SmartRecruiters: `https://api.smartrecruiters.com/v1/companies/<company>/postings`
Filter titles with words such as qa, quality assurance, test, tester, testing, sdet, and locations with the customer's places
(for Ireland: Ireland, Dublin, Cork, Galway, Limerick, EMEA). A wrong company name just returns nothing. Record in the run report which
companies were checked and how many jobs each had.

Checked on 22 Dec 2026, no QA/test job in Ireland at the time: Greenhouse (Intercom, Stripe, Kaseya, Tines, Flipdish,
Squarespace, MongoDB, Qualtrics, Datadog, Toast, Cloudflare, Okta, Elastic, GitLab, Asana, Figma, Dropbox, Airbnb,
Coinbase, Pinterest, Reddit, Twilio, ZoomInfo, Wise, N26, NearForm, LearnUpon); Lever (Palantir, Sonatype,
Contentsquare, Zartis); Ashby (Wayflyer, Workhuman, Evervault, Paddle, Pleo, Lunar, PostHog, Synthesia, Multiverse,
1Password, Snyk, Sentry, Plaid, Notion, Ramp and others). Kaseya hires QA in the US, India and Canada, not Ireland.
Large employers on Workday (Fiserv, State Street, Workday, BD, Analog Devices, Aptiv, McKesson) need the customer to
sign in to apply.

## C. Which jobs to apply for

Apply when **all** of these are true:
1. The job is in a place the customer accepts (on-site, hybrid, or remote from there), in any country.
2. The title or the day-to-day work matches a target role in `profile.md`.
3. The customer has most of the must-have skills **in `record.md`**. Missing one or two "nice to have" skills is fine.
   Asking for 1–2 more years than the customer has is fine; apply and answer the years question truthfully.
4. The job is open, and posted in the last 30 days (newest first).
5. It is not already in `status.csv`.

Skip, and write the reason in the run report:
- **Permission:** the advert accepts only Stamp 4 / EU passport / spousal Stamp 1G, or says "no sponsorship" while the
  customer's permission ends soon. Never give personal visa advice to the customer; just record the reason.
- **Wrong field:** pharma/GMP/GxP validation, manufacturing quality, hardware test-rig design, localisation (native
  language) testing, unless the customer targets these.
- **Must-have skills the customer lacks:** e.g. C#/.NET-only, Angular-architect, OAuth/security/load-testing specialist,
  when `record.md` shows none of them.
- **Far too senior:** Head of, Director, Manager of a team, unless the customer targets it.
- **Duplicate:** the same role posted again by another site or agency.

## D. Order of work
1. Search all sources (B) and build one list: company, title, location, link, posted date, how to apply (B4).
2. Remove duplicates and skips (C).
3. Apply first to jobs that need no account, newest first.
4. Collect account / CAPTCHA / personal-question jobs for the customer (step U) with everything else ready.

## E. Tailor the CV (truthful only)
Follow `CV-RULES.md` for every CV and cover letter; the steps below are the minimum. Who does each step is in `COMPANY.md`.
1. Save the advert text to `jobs/<job_id>/jd.txt`, add the job to `status.csv`, run `tailor.py prep`.
2. Write `resume.md` from `record.md` facts only: reorder and reword real experience to match the advert. Never add a
   tool, number, employer, title, date or degree that `record.md` does not have.
3. Run `tailor.py build`. The rules in `apply-desk/CLAUDE.md` apply. **A score of 70 or more is accepted** when the
   remaining gaps are skills the customer truly lacks (founder decision, 22 Dec 2026). Never push the score up with
   untrue words.
4. The CV must read like a person wrote it: plain verbs, no buzzwords, no em dashes, 2 pages at most.
5. LinkedIn Easy Apply uses the CV saved on the customer's LinkedIn profile; pick the newest correct one.

## F. Fill the form like a careful person
1. Use the customer's details from `answers.md` exactly: name, email, phone, address, salary, notice, start date,
   permission answers, diversity answers.
2. **Every answer must be true.** For yes/no screening questions, answer "No" when the customer does not have the
   thing. Years of experience = the real number. Never tick "Yes" to get past a filter.
3. A question `answers.md` does not cover and only the customer can answer (personal opinion, "how have you used AI",
   criminal convictions, anything personal) → stop that application, put it in step U.
4. **Long text** (cover letters, "why do you want this job"): write it from `record.md` facts, 150–300 words, in the
   customer's voice. Put it in the box by setting the field value directly, not by typing key by key (typing drops
   letters on LinkedIn). Read it back on the review page before submitting.
5. Cover letter only when the form asks for one.
6. Tick only the consent boxes the form requires (privacy / data processing). Untick "follow company" and marketing
   boxes.
7. Upload the tailored CV (Word file, PDF where Word is refused).
8. Before pressing Submit, read the whole review page once: name, email, phone, CV file name, every answer, the cover
   letter. Fix anything wrong.
9. Do not press Escape or close the dialog before the "application sent" confirmation appears (LinkedIn saves a draft
   instead of sending).
10. Wait for the confirmation page or message. No confirmation = not applied.

## G. Things an AI must never do
- Never type or store a password, create an account that needs a password, or ask for a password in chat. If a site
  needs a sign-in, use the browser's secure sign-in card so the customer types it, or put the job in step U.
- Never solve a CAPTCHA, "I'm not a robot" or "verify you are human" check. Put the job in step U.
- Never invent facts, numbers, skills, qualifications or answers.
- Never apply twice to the same job.
- Never put visa/stamp, nationality, date of birth or a photo on the CV (form answers only).
- Never put customer CVs, answers, passwords or tokens in GitHub.
- Never give the customer personal visa or immigration advice.

## R. Record every application
After each confirmation:
1. Update `status.csv`: status `applied`, date, and a note (site used, cover letter yes/no, anything unusual).
2. Run `push/sync.py <client>` so the platform has the job (match), then
   `autopilot.py self-applied <candidate-id> <email> <job-url> --on <date> --notes "..."`.
   Use the full `platform_candidate_id` line from `profile.md` (it contains a colon; do not cut it).
3. Applications made with the LinkedIn-saved CV have no platform CV; sync holds them back until the match exists, so
   always sync first, then `self-applied`.

## U. Hand back to the customer (what only they can do)
Give the customer one clear list, each item with the link and what to do:
- **Sign-in needed:** company and site; "sign in, then tell us and we fill the rest" (CV already made).
- **CAPTCHA:** form already filled; "tick the box and press Submit".
- **Personal question:** the exact question; "answer in your own words".
- **Decision needed:** e.g. "this employer cannot sponsor; still apply?"

## Z. Report at the end of every run
After the run, the Quality department (`quality-auditor`) checks every department and adds its report.
Write the run report (project doc or `clients/<client-id>/sync/` log) with:
1. Applications sent (company, role, location, site, date, CV used).
2. Every source checked (B1, B2, B3) and how many new jobs each gave, including sources that were blocked.
3. Jobs skipped and why (C).
4. The customer's to-do list (U).
5. Platform problems found, with a short description.
Then tell the person who asked, in plain words: how many sent, how many waiting on the customer, what is next.

---

## Change log
- 2026-12-22: First version, written from the first full end-to-end run for a real customer (17 applications).
  Rules added from that run: search every source, not LinkedIn only; score 70+ accepted for truthful CVs; set long text
  directly; sync before self-applied for LinkedIn applications; hand-back list for sign-ins, CAPTCHAs and personal
  questions.
- 2026-12-22: Added B5 (fast board check) and Cpl form steps; marked Morgan McKinley as hard to filter.
- 2026-12-23: Jobs in any country, not only in Ireland: the customer's own places decide (A2, B1, B5, C1).
