# From finding a job to the report, A to Z

**Who reads this:** every person and every agent before work for a customer of GradHarbour. Go from A to Z and leave no step out, also when the request was short.

**What a program does and what a person does:** programs find, read, score, write and check. A named person of the team decides about every role, fills in the last things, ticks, signs in and presses Submit. Where this page says **person**, no program does the step. The commands are in `AGENTS.md`, one run is in `RUN.md`. Where they differ about applying, this page wins, and part G wins over everything.

Details of a customer never go into this file.

## A. Before you start

1. **Read the customer's folder:** `profile/facts.md`, `profile/candidate.json`, the answers and the list of jobs. `python gradharbour/run.py start` fetches all of it from GradHarbour. Nothing there yet, or the facts are not confirmed: no CV is written. Never invent a fact.
2. **Know what they want** (they say it on GradHarbour, `python tools/world.py me --client <id>` shows it):
   - the roles, and titles that mean the same;
   - the places they accept: country, city or county, remote, hybrid;
   - where they may work, until when, and whether they need a sponsor;
   - pay now and wanted, notice, first day;
   - how many applications a day, and employers they never want.
3. **Read the list of jobs.** Every job there is done or in work. Never apply twice to the same job, also when it is posted on a second site or by a second agency (checked).
4. **Sending is a person's step.** `GRADHARBOUR_SUBMISSIONS_ENABLED` stays `false` until an owner turns it on in writing. A person applies by hand and records it (R).
5. **The report starts with the search.** `run.py` keeps it. Add what you see on the way.

## B. Where to look: every source, every run

Look at **every** source below, newest first, for the roles of the customer, with several sets of words. For a tester: `QA`, `tester`, `test engineer`, `test automation`, `SDET`, `test analyst`, `quality assurance`, and tools such as `Selenium`, `Playwright`, `Cypress`, `REST Assured`, `API testing`. Report every source that was asked, how many new jobs it gave, and which one was blocked. "Only LinkedIn" is not a finished search.

**The hourly command reads by itself:** the boards of B5, and the employers' own lists on Workable, Personio and, when the team switches it on, Workday (`gradharbour/sources_ie.py`), and the career pages that big employers run themselves (`tools/board_readers.py`: Amazon and Google, and with the switch for Workday 28 more). Since 27 December it also finds every other employer that has a job for our customers now (`gradharbour/open_list.py`, see B5). A site that the team switched off for a customer is not used for them. What Scrape Studio found is with the customer's list already, when the team or GradHarbour's own check put it there: never copy a job from the page Jobs found. **A person or the scout looks at the rest.** Read politely: obey robots.txt, no log-in, no proxy, no trick around a protection.

Status: **tested** in a real run, or **to test**: write down what happens.

### B1. Job boards
| Source | Search (examples for Ireland, use the customer's places) | Notes | Status |
|---|---|---|---|
| LinkedIn, Easy Apply | `https://www.linkedin.com/jobs/search-results/?keywords=<words>&geoId=104738515&f_AL=true` | The quickest. Uses the CV on the customer's LinkedIn. Many forms add questions and a letter | tested |
| LinkedIn, all jobs of 14 days | the same without `f_AL=true`, with `&f_TPR=r1209600` | "Apply on company website". Open each one and see which system it is (B4) | tested |
| IrishJobs.ie | `https://www.irishjobs.ie/jobs/<words-with-dashes>`, such as `/jobs/qa-tester`, `/jobs/test-automation`, `/jobs/software-tester` | **Person only.** The site checks the visitor for a few seconds. Applying needs an account there. Many jobs repeat LinkedIn | tested |
| Jobs.ie | search on `https://www.jobs.ie` | **Person only.** The same owner as IrishJobs, look for more jobs | to test |
| Indeed Ireland | `https://ie.indeed.com/jobs?q=<words>&l=Ireland&fromage=30&sort=date` | It asks "verify you are human". Only a person passes that, a program never | tested, blocked by the check |
| Google Jobs | Google `<title> jobs Ireland`, the part "Jobs" | Many sites in one place, small employers too | to test |
| Glassdoor, Jobted, Recruit.net | their own search | Mostly repeats. Good for an employer that is missing | to test |
| Firecrawl, `jobs_search` | the tool | A wide index. It costs credits: once in a run, not once for each word | tested |

### B2. Agencies: look on their own sites, not only at their posts
| Agency | Where | Notes | Status |
|---|---|---|---|
| Cpl | `https://www.cpl.com/jobs?jobs.q=<word>` (a link with `keywords=` does nothing) | Its own form, no account. Apply Now opens a frame: open the address of the frame (`cpladmin.my.site.com/perFORM/...`) and fill it in there. It asks for work permission, notice, CV, adjustments and consent. Cpl posts for Covalen too | tested |
| Morgan McKinley | `https://www.morganmckinley.com/ie/jobs` | Mostly pharma, finance, engineering. `query=` and the search box did not filter: read the Technology list | tested, hard to filter |
| Hays Ireland | `https://www.hays.ie` | | to test |
| Sigmar Recruitment | `https://www.sigmarrecruitment.com/jobs` | | to test |
| Harvey Nash Ireland | `https://www.harveynash.ie` | | to test |
| Reperio Human Capital | `https://www.reperio-hc.com` | On IrishJobs too | to test |
| FRS Recruitment | `https://www.frsrecruitment.com` | | to test |
| Collins McNicholas | `https://www.collinsmcnicholas.ie` | | to test |
| Lincoln Recruitment | `https://www.lincolnrecruitment.ie` | | to test |
| Stelfox | `https://www.stelfox.com` | | to test |
| Brightwater | `https://www.brightwater.ie` | On LinkedIn Easy Apply too | to test |
| Realtime Recruitment | `https://www.realtime-recruitment.ie` | On LinkedIn Easy Apply too | to test |
| Oxford Global Resources, Experis, G MASS, Thomson Keene, Wallace Myers, ICDS, IT Search, E-Frontiers, Life Science Recruitment, Project Management Ltd (PM Group), Pinnacle | LinkedIn, IrishJobs | Seen on boards. Add their own sites once tested | partly tested |

### B3. The career pages of employers
Look at every employer below that hires the customer's kind of role. Add an employer when a run finds a new one.

- **Tech (Dublin, Cork, Galway, Limerick):** Kaseya, Workhuman, Fenergo, Intercom, Stripe, Wayflyer, Flipdish, Tines, Version 1, TEKenable, AQMetrics, Prudentia Sciences, Vantage, Mifinity, Covalen, Sabeo, Aurora Networks, Anduril, Dow Jones, SiriusXM, MongoDB, Salesforce, Workday, HubSpot, Zendesk, Qualtrics, Squarespace, Etsy, ServiceNow, Analog Devices, Aptiv, Ericsson, Apple (Cork), Amazon, Google, Meta, Microsoft, LinkedIn, TikTok.
- **Finance and insurance:** Fiserv, State Street, Mastercard, Fidelity, Citi, J.P. Morgan, Bank of America, Bank of Ireland, AIB, PTSB, Unum, Ayvens, Marsh, Flutter / Paddy Power, Susquehanna.
- **Consulting and services:** Accenture, Deloitte, EY, PwC, KPMG, Cognizant, Expleo, PA Consulting, McKesson.
- **Medical devices (software testing only):** BD, Stryker, Medtronic, Boston Scientific, Abbott.

### B4. How a site lets you apply
Open the page to apply and note the system. It stands in the address or at the foot of the page.
- **No account:** LinkedIn Easy Apply, Greenhouse, Lever, Ashby, Workable, SmartRecruiters, Recruitee, Teamtailor, Personio, BambooHR (often with a reCAPTCHA), forms of agencies such as Cpl.
- **An account:** Workday (`myworkdayjobs`), Taleo, SuccessFactors, CoreHR, iCIMS, IrishJobs, Indeed, Oracle Cloud. A person makes it with the customer's job email and signs in.
- A "Log in" link in the head of a page is no wall. "Please sign in to apply" is one.

Hand such a role over with the reason: `captcha`, `sign-in`, `account`, `code` or `unreadable`.

### B5. Many company boards at once
`tools/ats_boards.py` and `gradharbour/sources_ie.py` read the open lists that employers publish. `tools/board_readers.py` does the same for Workday and for career pages that employers run themselves. Their employers are in `tools/companies.py` and `sources_ie.py`. `gradharbour/open_list.py` finds the rest, the way career-ops does: an open list of about 800,000 jobs says which employers have one for our customers now, whoever they are, and then the employer's own board is read. Only what that board shows counts. To see who has a job of one kind: `python gradharbour/open_list.py "Staff Nurse" --place Ireland`. Employers on other systems are not on it, such as most Irish hospitals and state bodies: a person looks there.

Is an employer not among them? `python tools/find_board.py "Acme" --site <address of its careers page>` says which system it uses. To look at one more by hand:
- Greenhouse: `https://boards-api.greenhouse.io/v1/boards/<company>/jobs`
- Lever: `https://api.lever.co/v0/postings/<company>?mode=json`
- Ashby: `https://api.ashbyhq.com/posting-api/job-board/<company>`

Filter by the titles and places of the customer (for Ireland: Ireland, Dublin, Cork, Galway, Limerick, EMEA). A wrong name gives nothing. Report which companies were asked and how many jobs each had. SmartRecruiters is not read: its robots.txt does not allow it. Look at its career pages by hand.

Seen on 22 December 2026, no testing job in Ireland that day: Greenhouse (Intercom, Stripe, Kaseya, Tines, Flipdish, Squarespace, MongoDB, Qualtrics, Datadog, Toast, Cloudflare, Okta, Elastic, GitLab, Asana, Figma, Dropbox, Airbnb, Coinbase, Pinterest, Reddit, Twilio, ZoomInfo, Wise, N26, NearForm, LearnUpon); Lever (Palantir, Sonatype, Contentsquare, Zartis); Ashby (Wayflyer, Workhuman, Evervault, Paddle, Pleo, Lunar, PostHog, Synthesia, Multiverse, 1Password, Snyk, Sentry, Plaid, Notion, Ramp and others). Kaseya hires testers in the US, India and Canada, not in Ireland. Fiserv, State Street, Workday, BD, Analog Devices, Aptiv and McKesson use Workday: an account is needed.

## C. Which jobs

A job goes on when **all** of this is true:
1. It is in a place that the customer accepts, on site, hybrid or remote from there, in any country (checked).
2. The title or the daily work is one of their roles (titles that mean the same count).
3. **The confirmed facts** have most of its must-haves. One or two "nice to have" missing is fine. One or two years more than the customer has is fine too: apply, and answer the question about years truthfully.
4. It is open, and posted in the last 30 days. The day it was posted counts, not the day it was edited.
5. It is not on their list yet (checked).
6. Its title is not two steps above or below their level (checked, the rule of the website): a graduate is no head of finance.
7. Its fit reaches the lowest fit of the team (setting: `schedule.min_fit`), or the team asked for it.

Leave it out and write why:
- **Permission:** only Stamp 4, an EU passport or a spouse's Stamp 1G is accepted, or there is no sponsor and the customer needs one (checked, from what they said on the form) or their permission ends soon. Give the customer no advice about visas. Only note the reason.
- **Language:** it needs a language that the customer has not named on the form or in the facts (checked). Reason: `language`.
- **Pay** under their lowest (checked), and **an employer they never want** (checked).
- **Wrong field:** validation in pharma (GMP, GxP), quality in a factory, test rigs for hardware, testing of translations, unless they look for that.
- **A must-have that they lack:** only C# and .NET, an Angular architect, a specialist for OAuth, security or load tests, when the facts show nothing of it.
- **Far too senior:** Head of, Director, manager of a team, unless they look for that.
- **A duplicate:** the same role again from another site or agency (checked).

## D. In which order
1. Ask all sources and make one list: company, title, place, link, day, how to apply. `run.py start` does it.
2. Take out what is there already and what does not fit.
3. First what the team asked for. Then the roles that need no account: first those whose title, town and level fit best, and among equal ones the newest.
4. Make the roles with an account, a CAPTCHA or a personal question ready too, and hand them over (U).

## E. The CV, truthful only
`CV-RULES.md` counts for every CV and letter. At least:
1. Read the advert and the confirmed facts beside each other (`python gradharbour/run.py next <client>` prints both), and judge the role first. `run.py fit` prints the words of the advert that the facts prove, and those that they do not.
2. Write only from the confirmed facts: real work, in the words of the advert. Never a tool, number, employer, title, date or degree that is not there.
3. Build it and run the checks (`python gradharbour/run.py check <client> <id>`). The lowest scores are settings: ATS 85 (`resume.limits.ats`; an owner may give one customer 75 or 80), the scorecard 80 (`gh.audit`). A gap that the customer truly has stays a gap. Never lift a score with something untrue.
4. It reads as if a person wrote it: plain verbs, no buzzwords, no em dash, as many pages as the team set (one up to 5 years of work, else two at most).
5. LinkedIn Easy Apply uses the CV on the customer's LinkedIn. Choose the newest right one.

## F. The form (person)
Take it from GradHarbour's Apply queue: a "Not for me" of the customer shows only there.
1. Use the saved answers exactly: name, email, phone, address, pay, notice, first day, permission, diversity. "How did you hear about this job": the place where the role was found, or "Company website" or "Online job board" when the form does not name it. Diversity: "Prefer not to say", unless the customer wants to answer it.
2. **Every answer is true.** "No" when the customer does not have it. Years are the real number. Never "Yes" to pass a filter. The job title is the plain real one.
3. A question that no saved answer covers and only the customer can answer (an opinion, "how have you used AI", convictions, anything personal): stop, and ask them (U). In the cloud browser the AI answers first: only what a line of the confirmed facts proves, and that line is shown beside the form. The rest is asked. Consent, health, convictions and relatives are always for a person.
   A PPS number, a passport or bank details are never asked of a customer and never filled in: no application needs them. An optional box stays empty; when a form insists, tell the team (U).
4. **Long text** comes from the confirmed facts, as the customer speaks, 220 to 300 words for a letter. Put it into the field at once, not key by key: LinkedIn loses letters. Read it back.
5. A letter only when the form asks for one, or as the team set it.
6. Tick only the consent that the form needs. Take the tick away from "follow company" and from marketing.
7. Upload the CV as Word, as PDF where Word is refused.
8. Read the whole last page once before Submit: name, email, phone, name of the CV file, every answer, the letter.
9. Do not press Escape and do not close the window before "application sent": LinkedIn keeps only a draft then.
10. Wait for the confirmation. No confirmation means not applied.

At most 5 a day on LinkedIn, Indeed and Glassdoor together, always by hand in the customer's own account.

## G. What a program never does
- Never press Submit, tick a consent box, or use a one-click apply. Never approve a role or a CV.
- Never type or keep a password, make an account, or ask for a password or a code in a chat.
- Never solve, skip or pass on a CAPTCHA, "I'm not a robot" or "verify you are human".
- Never invent facts, numbers, skills, qualifications or answers.
- Never apply twice to the same job.
- Never put a visa, a stamp, nationality, a birth date or a photo on a CV. Such answers go into the form only.
- Never put a customer's CV, answers, passwords or keys into GitHub.
- Never give a customer advice about visas or immigration, and never judge their right to work: take what they told us, and give the words of the advert to a person.
- Never use a customer's personal email for applications, only their job mailbox at GradHarbour (`RUN.md`).
- Never contact a real employer or submit anything for a made-up customer (`demo-*`).
- Never send an email or a message as a customer.

## R. Record every application
1. **Person:** after the confirmation press **Mark applied** in the Apply queue, with the confirmation number or the tick that you saw it. Note the site, whether a letter went, and anything unusual.
2. A customer applied by themselves: `python tools/applyjet.py log <id> applied --self --note "<site, letter yes or no>" --client <id>`, then `python tools/gradharbour.py push <id> --send`. The role goes first and the application with it, so nothing has to be done in two steps.
3. With the CV on LinkedIn there is no file of ours: write its file name into the note.

## U. Hand over what only a person can do
**To the team,** with the link and everything else ready: `python tools/applyjet.py set <id> "handoff=WAITING: <what to do> <link>" --client <id>`.
- **Sign-in or a new account:** which company and which site. The CV is made.
- **CAPTCHA or a code:** a person of the team does it. A code that went to the customer's phone: close the role. The customer is never asked for a code.

**To the customer,** through **Ask the customer** in the Apply queue, never by chat:
- **A personal question:** the exact words of it, "please answer in your own words".
- **A detail that is missing** in the facts or the saved answers.

**The team decides** what only looks like a question for the customer: "this employer says nothing about a sponsor, shall we still apply?" A customer can stop a role at any time with "Not for me".

## Z. The report at the end
`python gradharbour/run.py finish <client>` sends the numbers. Say as well:
1. What was sent: company, role, place, site, day, CV. (The Apply queue has it.)
2. Every source that was asked (B1, B2, B3), how many new jobs each gave, and which were blocked.
3. What was left out, and why (C).
4. What waits for a person or the customer (U).
5. Faults of a tool or a page, in one line each.

Then tell the person who asked in plain words: how many are ready, how many wait, what is next. After the run the Quality department looks at all of it (`COMPANY.md`).

## How this page changes

A founder (Akshay or Deepak) or Akash says "change the rule about X". The rule is changed on a branch, with a pull request, and merged when the checks pass. Add a line here.

- 2026-12-22: First version, from the first full run for a real customer (17 applications). Rules from that run: every source and not LinkedIn only, long text at once, a list of what only a person can do. Then B5 and the steps of Cpl's form.
- 2026-12-23: Jobs in any country: the customer's own places decide.
- 2026-12-25: Moved here from `apply-desk/PLAYBOOK.md`, with the new commands. Sign-ins, accounts, codes and CAPTCHAs are the team's and not the customer's. The lowest scores are settings. SmartRecruiters is not read by a program.
- 2026-12-27: The hourly command also reads the career pages of big employers (Deepak: use how career-ops searches for jobs). The rules of the writer ask for proof behind every verb.
- 2026-12-27: The hourly command finds every employer that has a job for our customers now, not only those on our lists (Deepak: the way of career-ops, made to fit ApplyJet in GradHarbour). The best fit comes first and not the newest, a title may have another name for the same work, and one that is two levels off is left out.
- 2026-12-28: The AI answers the questions of a form from the confirmed facts, with proof, and a person is asked only for the rest (Akshay). A PPS number is never asked: applying does not need it (Akshay).
- 2026-12-28: Each customer has a browser of their own in the ApplyJet window, signed in by a person and signed in still the next time (Akshay). LinkedIn, Indeed and Glassdoor stay by hand and at most 5 a day; the program refuses to work there.
