# Scrape Studio

Scrape Studio reads employers' own job lists, says which jobs are open, and finds the work addresses of people who hire. It runs **inside
GradHarbour** since 30 December 2026: no key, no second server and no computer of ours that has to be on. The team asks for something in **Operations >
Jobs found > Requests**, and it begins at once.

| Code | What it does |
| --- | --- |
| `server/studio-run.mjs` | Takes a request, reads, says how far it is. The Durable Object `ScrapeStudio` |
| `server/studio-boards.mjs` | The job systems of employers and how each list is read |
| `server/studio-net.mjs` | How it asks other sites: robots.txt, one request a second, size, time |
| `server/studio-words.mjs` | What an advert says: place, level, sponsorship |
| `server/studio-languages.mjs` | Which [languages](#languages) it needs, all of them or one of several, and which are a plus |
| `server/job-places.mjs` | Which countries a place is in, the way of working and the kind of contract |
| `server/studio-keep.mjs` | [What is kept](#what-is-kept): no entry that is no job, no double, and the pay as numbers |
| `server/studio-people.mjs` | Work addresses that stand on an employer's own pages |
| `server/studio-site.mjs` | Which website belongs to an employer ([Their website](#what-the-team-can-ask-for)) |
| `server/studio-advert.mjs` | [The advert](#the-advert) in the opened job |
| `server/studio-list.mjs` | The employers it starts with |
| `server/studio-set.mjs` | The team's settings: the countries, how old an advert may be, how long a job stays |
| `server/scrape-studio.mjs` | The list of jobs, the requests, and the door for [one outside](#a-scrape-studio-outside) |
| `server/job-list.mjs` | The list for [the job search](#the-job-search), the searches the team keeps |
| `server/job-fits.mjs` | Which job suits which customer |
| `dist/staff-jobs-*.js` | The page. `staff-jobs-search.js` is the search itself, without a page |

Migrations `0047`, `0050`, `0057`, `0071` and `0072`. Checks: `server/check-studio-inside.mjs` (it reads made-up websites with a made-up clock), `check-studio-advert.mjs`,
`check-studio-languages.mjs`, `check-studio-keep.mjs`, `check-job-places.mjs`, `check-scrape-studio.mjs`, `check-job-list.mjs`, `check-jobs-search.mjs`, `check-job-fits.mjs`, and `check-jobs-page.mjs`, which clicks
through the page in a real Chrome.

## The rules

- **It reads only when somebody asked**, or at the times they chose. Nothing starts by itself.
- **Only employers' own public lists.** Never LinkedIn, Indeed or Glassdoor, never behind a log-in.
- **It asks politely.** Before the first request to a site it reads its robots.txt and keeps to it. One request at a time to a site, at least a second apart, or as slowly as the
  site wants. It says what it is: `ScrapeStudio/5.0 (reads public job boards; obeys robots.txt)`, and nothing about us.
- **A no is a no.** A site that refuses, or shows a page to prove that one is a person, is left alone and named under Employers. There is no way around it here, and none is to be built.
- **Nothing about a customer goes in.** The form refuses an email address, the full name of a customer (however its accents, hyphens and apostrophes are written) and
  the addresses of LinkedIn, Indeed and Glassdoor. It cannot know a first name alone. Starting a request from a customer fills in only their job titles.
- **No text of an advert is kept.** It is read once for its level, languages, sponsorship, way of working and pay, and then forgotten. Whoever opens a job reads it on the employer's
  site at that moment ([The advert](#the-advert)).
- **Nothing useless is kept.** Jobs go 7 days after their employer last showed them, or after the days the team chose ([What is kept](#what-is-kept)).

## What the team can ask for

| Request | What happens | How long |
| --- | --- | --- |
| Search for jobs | Reads every employer that was not read in the last 12 hours, then lists the open jobs that fit the titles, places, levels, ways of working, days and languages | Seconds, or as long as reading everybody |
| Read one employer | Takes the careers page or the website, finds the job system behind it, puts the employer on the list and reads it | Seconds |
| Find HR emails of an employer | Reads up to 8 pages of their own website: contact, careers, team | Under a minute |
| Read every employer again | Reads everybody on the list. New jobs come in, jobs that are gone close | About a quarter of an hour |
| Find people who hire (in **Start outreach**) | As HR emails, for many websites, or for the employers with open jobs in a place, and only people with these job titles | A few seconds a website |

The short ones go before the long ones. The same request is not made twice: whoever asks again gets the one that is there. A search and "Read every employer" can
**repeat** on weekdays at 06:30, or at 06:30 and 13:00, Irish time. That is off until a person chooses it for one request.

**Which jobs are kept:** every job in the countries under **Requests > Countries to read** (Ireland and the United Kingdom to start with, up to 12), and those from home for all of Europe
or the whole world. A search for another place also keeps the jobs there with its titles. When a country is added, or older adverts are wanted, the next request reads every employer again,
also those that were read a short time ago. A reading at work goes on with the new choice from the next employer on.

**Which systems it can read:** Greenhouse, Lever, Ashby, Workable, Recruitee, Rippling, Personio, Teamtailor, BambooHR, Breezy, HireHive, HiBob, Workday, and the lists of Amazon and
TikTok. An employer whose careers page is made by hand cannot be read: the request says so.

**When a job closes:** when it is not on the employer's whole list any more. Half a list closes nothing. A list that is suddenly empty, that lost more than half of the jobs we have from it (when these
are 3 or more), or that is not there any more can be a fault of the site for some minutes. So it is looked at twice, and only a second look **at least 6 hours after the first** closes the jobs. After five times "not there", each 6 hours
after the one before, the employer is not read any more (**Employers**, "Not read"). A site that does not answer or refuses us closes nothing.

**One job is one row**, whatever its employer changes (`srMatch` in `server/studio-run.mjs`). A job with a new title often has a new address, and an advert that is put up again can have a new number at the
address it had. Its row takes the new one. Only when the old address is a role of a customer the row keeps it, because the role finds its job by it; the new address is then the one to apply at.

**Which addresses are taken:** only work addresses that stand on the employer's own page, with the page and the day. Never one made out of a name, never a private one, and
never one for complaints, privacy or accessibility. Somebody on the do-not-contact list does not come back.

**Their website:** HR emails are looked for on the employer's own website, and a job shows them when it knows that website. While a list is read, its adverts are looked through for an address that fits the
employer's name. When they have none, the home page of the list is asked for, once: most systems have a place for the website there (BambooHR, Workday and Rippling have none). No address is ever built out of a
name, and one that does not fit the name is not taken, because a wrong website is worse than none. Where none was found nobody looks again, until somebody types the website under **Employers > Add an employer**.
One reading looks at 150 home pages at most, the next one goes on.

## How it runs

Reading long lists takes more processor time than a Worker gets on Cloudflare's Free plan (10 ms). So the reading runs in one Durable Object, which the Free plan has too and which
gets 30 seconds for each step. `wrangler.jsonc` binds it as `STUDIO`. There is only one, so there is only one reading at a time.

1. `POST /api/staff/scrapes` writes the request and wakes the object. The 5-minute check (`studioTick`) looks too, so a lost call costs five minutes at most, and a request
   that repeats is started there.
2. The object works in steps, one alarm each: at most 45 requests to other sites and 44 calls to the database (the plan allows 50 each), 5 sites side by side, 20 seconds. The rest
   waits for the next step, a second later. What it is doing is kept in its own storage.
3. A step that dies is done again, one employer or website at a time. The one that stops it twice more is left out, and everybody else is read. When the database refuses, the same employers are read again a minute later; after five times the request ends and says so.
4. What was found is saved like a post from outside (`jfSave`), so suggestions for customers, closed roles and the list work the same way.

**The employers** are in the table `scrape_sources`. The first look, or the first request, puts in those of `server/studio-list.mjs`: 755 public lists, 67 of them picked by
the team. A later version of that file (`SO_VERSION`) adds new ones and never changes or switches on one that is there. A list that gave way to a better one of the same employer stands in `SO_GONE` and is switched off.

**A list whose adverts are very long:** Greenhouse gives all adverts of an employer in one answer. When that answer is longer than 24 MB, the adverts are read one by one, the 150 newest first, and the next readings
bring the others. The request says how many still come.

**To add a job system:** one entry in `SB_SYSTEMS` in `server/studio-boards.mjs` (its name, its home page, how to read its list, and `texts`, `one` or `fill` when it gives its adverts), its address in
`SB_HOSTS` or `SB_SUBS`, a made-up list in `server/check-studio-inside.mjs` and a made-up advert in `server/check-studio-advert.mjs`.

## What the team sees

**Operations > Jobs found** (owner and admin):

- **Jobs:** [the job search](#the-job-search). The best way through a day: choose a customer under **Jobs for**, where the
  number of suggestions stands beside each name.
  - **Suggested** has their jobs, best first, with the reasons. Tick some, then **Add 4 roles** or **Skip 4**. Nothing is ticked at the start.
    **Undo** takes the last ones off again. A role that somebody decided, holds, or made a CV or an application for stays.
    **Next: name, 9 suggested** goes on to the next customer who has some.
  - **Added** and **Skipped** show what was done: **Open role**, **Take off**, **Suggest again**, and **Put back** when a closed advert is open again.
  - **All jobs** is the search with how well each job fits this customer. **Look for their roles** fills in their target roles. Adding one is the
    team's decision, also of a job the stops hold back. What speaks against it stands beside it ("Against it: level senior") and goes with the role into the Apply queue as a note.
  - **Closed with their advert** lists the roles that closed by themselves in the last 24 hours, with **Put back**.
- **HR emails:** every hiring contact, with a search of its own: name, employer, title or address, country, kind, how sure the address is, and whether the employer has open jobs now. They come from requests, from
  Start outreach and from lists the team uploads.
- **Requests:** at the top [what is read and kept](#what-is-kept): the countries, how old an advert may be, how long a job stays, and whether every employer is read on weekdays. Under it: ask Scrape Studio, see how
  far it is, open exactly the jobs a request found (**Show 12 jobs**), cancel, or stop one that repeats.
- **Employers:** everybody whose job list is read, with how many jobs they have for us, when they were read last and what went wrong. **Stop** and **Read again**
  for one employer, **Add an employer** for a new one.
- **Score a link:** how well the own CV of a customer fits an advert somebody pasted, with what fits and what is missing. Scrape Studio has
  nothing to do with it: the tool that writes the CVs answers ([AGENT-LINK.md](AGENT-LINK.md), Orders with papers). **Put it on the list** makes a role of it.

## The job search

**Operations > Jobs found > Jobs** works like the search of a job portal: what (a title, a skill, an employer), where (a town, a country, "remote"), and a row of filters. Beside each choice
stands how many jobs it would leave. A choice that leaves nothing stays visible with 0.

| Filter | What it goes by |
| --- | --- |
| Remote jobs | `way` is `remote`. **More** has hybrid, on site and "not said" |
| Date posted | The day the employer posted the job, or posted it again. Without a day: the day it was found here, and the row says "Found". **Only reposted** is in it |
| Country | `country`. A job from home for all of Europe, or for the whole world, is a choice of its own. A country that is not read yet is offered to be added |
| Languages | [Languages](#languages). To start with only the jobs for which English is enough. A line says how many more there are |
| Level, job type, employer | As the employer says it. "Not said" is a choice of its own |
| Pay | At least so many euro a year. Hours, days, weeks and months count as a full year, and other money by the European Central Bank's rates (`EURO` in `dist/staff-jobs-search.js`, about, never shown as a sum) |
| More | Sponsorship offered or not refused, no agencies, pay given, HR emails there, new since yesterday |

- **What counts as a match.** All words of the title, or the skill, wherever they stand. Several are separated by commas. "Remote sales jobs in Ireland" is understood as typed. Best match puts the title before the
  employer and the department.
- **Its address holds the search** with its order, the part that is open and the request it shows, so it can be sent to a colleague. It never names a customer. Back closes a job, then goes to the search before.
- **When there is a newer list** while somebody searches, the page offers it above the list and does not move what is on screen.
- **Saved searches** are for the whole team, at most 40. A name or an email address of a customer in one is refused.
- **One job** opens beside the list, on a phone from below: place, days, pay, contract, languages, what else the advert says, when it will be deleted, who hires at this employer, whose list it is on, and
  [the advert](#the-advert) itself.

**How it works.** The page loads all open jobs once (`/api/staff/jobs-found/list`, 1,500 at a time, kept a day by the browser until the list changes) and looks through them itself (`dist/staff-jobs-search.js`). So every
filter answers at once, and a search costs the database nothing. Going through the jobs in the database for each search would use up the rows of a day with two hundred searches. Routes, for owners and admins:
`GET /api/staff/jobs-found` (what the page starts with), `/list`, `/contacts`, `/marks?ids=&customer=` (how well up to 50 jobs fit), `?job=<id>`, `/advert?job=<id>`, `POST /searches`, `DELETE /searches/<id>`, and
`POST /api/staff/scrape-keep`.

**To add a filter:** 1. a column in a new migration, worked out when a job comes in (`jfCheckJob`), never when somebody searches; 2. its name in `JL_JOB` (`server/job-list.mjs`), and `JL_FORMAT` up by one; 3. a line in
`dist/staff-jobs-search.js` and one in `staff-jobs-board.js`; 4. `JL_FILTERS`, so that it can be saved; 5. `server/check-jobs-search.mjs`, which compares every number beside a filter with a plain count.

## The advert

The words of an advert are not stored, so the opened job reads them on the employer's own site. It asks 0.4 seconds after the job was opened: whoever only goes through the list asks nobody for anything. The words stand
last in the job, so nothing moves when they come.

- **Asked by the reader itself.** `/api/staff/jobs-found/advert?job=<id>` hands the list, the number and the address of the advert to the Durable Object, and nothing else. So robots.txt, one request a second and
  "a no is a no" count here too, also while every employer is being read.
- **Only text.** Headings, paragraphs and lists, never markup of somebody else, at most 400 pieces or 40,000 letters. Points that somebody typed are a list too, and a sentence that was copied out of a PDF in
  several lines is one sentence again.
- **Forgotten.** The last 20 adverts, and the last list when it is not longer than 4 MB, stay in the memory of the object for 10 minutes, and 20 in the open page. Nothing is written down.
- **Where from.** Greenhouse, Lever, BambooHR and Workday give a single advert. Ashby, Workable, Recruitee, Personio, Teamtailor, HireHive and HiBob give all of theirs with the list. Rippling, Breezy, Amazon and TikTok
  give none that can be shown here. Then the job says why, and **Open advert** leads to it, as when a site refuses, does not answer or has taken the advert down.

## Languages

Most people speak one or two languages, so a job that needs one more is no job for them. Every advert is read for the languages it asks for (`server/studio-languages.mjs`):

| `speaks` | It means | Example |
| --- | --- | --- |
| `de fr` | German **and** French: every one is needed | "You are fluent in German and French." |
| `de/fr` | German **or** French: one is enough | "Fluent in German or French." |
| `de fr/nl` | German, and one of the other two | "German is a must, and French or Dutch." |
| `xx` | A language it does not name | "Fluent in a second European language." |
| empty | English is enough | |
| not known | Only the line on the employer's list was read, not the advert | |

`speaks_plus` has those that are only a plus ("Spanish is an advantage"). English is never named: the adverts are for people who speak it.

- **The filter:** without a choice it shows jobs for which English is enough. With German chosen it shows those and the ones that need only German. A job that needs German and French stays out until both are chosen.
- **A customer** gets a suggestion only when they speak every language it needs. Their languages count from the level B2 on, as they stand in their details.
- **When in doubt, nothing is said.** "Our customers speak 20 languages" and "the German market" are no requirement. `check-studio-languages.mjs` has the sentences, taken from 10,577 real adverts of December 2026.

## What is kept

Every job is checked before it is stored, and each thing it says has a column of its own. **Left out** before anything is stored:

| Reason (`rejected`) | What it is |
| --- | --- |
| `no-job` | An entry that is no job: "Talent community", "General application", "Don't see your role?", "Test job". "Head of Talent Community" and "Software Engineer (Test)" are jobs |
| `over` | Its last day to apply has passed |
| `too-old` | It was posted before the days under **Adverts posted** (60 to start with) |
| `duplicate` | The same advert twice, word for word. The newest one stays. When it goes, or one of the two gets another title or place, the other comes in again |

**How long.** A job goes **7 days after its employer last showed it**: it stood on the list that was read, or its advert was opened. **Requests > Delete jobs not shown for** changes that at any time to 5, 7, 14, 30, 60 or
90 days. Fewer than 5 would empty the list every weekend, when nobody is read. The page says how many jobs the change takes away. It counts from the next clearing, every night at 03:15 UTC, so a wrong choice can be taken back until then. So with 7 days the list is empty a week after the last
reading, unless **Read every employer** is set to weekdays.

At the same clearing go: jobs that are over, that got too old, or that are only in a country the team took off, and requests that are over, after the same days. **A job on a customer's list stays** while its employer shows it, however
old it is, and for 60 days after it closed: from it the role says "Advert closed", and the emails to HR know the employer's website. The customer's role, CV and application are records of their own: no
clearing touches them. At most 8,000 jobs go in one night, in a step of their own after everything else, so a fault there stops no other clearing; that night counts as failed. The code is `jobsNightly`
(`server/retention.mjs`) with `SR_OVER` (`server/studio-set.mjs`).

**The pay as numbers** (`kpPay` in `server/studio-keep.mjs`). A sum is for what stands nearest to it, behind it first: "€35,000 per annum, paid monthly" is the pay of a year. How long somebody works
("39 hours per week") and when the money comes ("paid monthly") say nothing about the sum. When nothing is said, 10,000 and more is for a year. A sum for something else ("€120 per shift",
"€1,000 per fortnight") is not turned into one of ours: then the page shows the employer's words.

**How much room it takes:** a job is about 500 bytes, 3,000 jobs are about 2 MB. The page says what the database holds of the 500 MB of the Free plan.

## Jobs for a customer

The last step of the 5-minute check (`jobs-fill`) compares the open jobs with every customer whose service is running, is not paused and
finds jobs, whose permission to work has not ended, and who has target roles. What fits is kept in `job_fits` as a **suggestion for the team**. The customer sees nothing of it.

**What they wish for** comes from the form as they wrote it. "Data Analyst / BI Analyst", "Accountant or Auditor" and "Data Analyst (SQL, Python)"
are read as job titles; "Dublin 2", "Greater Dublin", "All of Ireland" and "UK or Ireland" as places; Sandyford counts as Dublin, and "Dublin, OH" does not.
A word like "Manager" or "Engineer" alone fits every other job, so it is left out and the page says so. "Graduate Engineer" looks for
engineers' adverts of that level. Only the first 12 job titles are used.

**First the stops.** A job is never suggested when: the title is another job; the employer is on the customer's list to leave out; it asks
for, or is written in, a language they do not speak; it refuses sponsorship and they need it; its level is two steps away; it is in
another place (and they would not move); it is past its date; they had a role with this employer and title in the last 90 days, or it is on
their list already (an employer is the same with and without "Ltd" or "Ireland" in its name); or as many customers have it as "Same job for at most" allows (`team.sameJob`, 2).

**Then a score** of 0 to 100: title 50, level 15, place 15, a skill in the title 15, how new it is 5. Something the advert does not say
costs a few points and is said in words ("Level not stated"). A job that looks like one the team declined loses up to 25. Under the customer's
**Lowest fit** (70) nothing is kept. Score and reasons are for the team only.

| "Jobs found" (Settings, for everybody or for one customer) | What happens |
| --- | --- |
| Suggest (the standard) | The jobs are listed, a teammate adds or skips them |
| Off | Nothing is suggested |
| Add | The best ones go on the list by themselves, up to the day's number. Off until a person chooses it |

An added job is a role "to decide" in the Apply queue. Nothing here decides a role, makes a CV or tells the customer anything.

A skipped job does not come back by itself. A suggestion goes when its job closes or changes; a changed one is compared again. A changed
role, place or setting of a customer makes a new comparison. The step reads at most 2 million rows a day (the database gives 5 million), so
after a big change, or on the first days, the last customers wait until the next day.

## What counts as sponsorship

`visa` says what the advert itself says about sponsoring a work permit. English adverts only, sentence by sentence.

| Value | It says that this employer does | Examples |
| --- | --- | --- |
| `offers` | | "Visa sponsorship is available for this role." "We can sponsor your work permit." "This role is eligible for a Critical Skills Employment Permit." "Visa sponsorship: Yes" |
| `refuses` | not | "We are unable to offer visa sponsorship." "You must be able to work in Ireland without sponsorship." "Sponsorship is not available." "Visa sponsorship: No" "Stamp 4 or EU passport required." |
| empty | say nothing, or nothing clear | "You need the right to work in Ireland." "You must hold a valid work permit." "EU citizens only." "Stamp 1G holders are welcome." "Will you require sponsorship?" "Sponsorship may be considered." |

- **The right to work alone is no refusal.** Our customers have that right for some time. Only a sentence about sponsorship or a permit counts.
- "Sponsor" has other meanings: sponsored products, a clinical trial's sponsor, an event's sponsors, a job that sells sponsorship.
- A job about visas is no offer: "You will advise clients on visa sponsorship."
- An advert that says both, "may", "usually" or "case by case" is empty.

`refuses` takes the job away from a customer who will need sponsorship, so say it only when it is certain. `offers` and empty take nothing
away: the team reads "Offers sponsorship" or "Sponsorship not stated".

## When something is wrong

| What you see | What it is | What to do |
| --- | --- | --- |
| A request stays "Waiting" | Another one is being done, or the call was lost | Wait five minutes. Still waiting: the Worker's log in Cloudflare says why ("Scrape Studio did not wake up") |
| A request stays "Being done" with no news | A step died; it goes on by itself within five minutes | After 24 hours it is asked for again by itself. Sooner: **Cancel**, then ask again |
| "It does not let programs read its list." | The employer's site refuses programs | Nothing. Open its page by hand |
| "Its list is not at this address any more." | They moved to another job system | **Add an employer** with their website. The old one is dropped by itself |
| "2 jobs left out: no address of their own." | Their adverts have no link, or all share one | Nothing. One job is kept for one address |
| "No list of jobs that can be read was found" | The careers page is made by hand, or shows its jobs only to a browser | Open an advert there and enter its address, or look by hand |
| A customer has no suggestions | The page says why: paused, no target roles, target roles that are too general, an ended permission to work, jobs found is off, or nothing fits yet | Repair it in their details, or look at **All jobs** |
| New jobs came and a customer has no new suggestions | Nothing fits them, or the step has read its rows of the day (it goes on after midnight, Irish time) | **All jobs** shows them at once; the suggestions follow |

## What is stored

`job_fits` is customer data: which job suits which person, with the reasons. Scrape Studio never reads it, it is not on the customer's
page, and it is not in the daily backup, because it is worked out again. Deleting a customer deletes it.

`job_finds` (one row per advert, never its text), `scrape_requests` (`jobs_json`: the numbers of the jobs a request found), `scrape_sources` and
`agent_keys.scope` hold no customer data. `job_searches` has the searches the team keeps. When jobs and requests are deleted: [What is kept](#what-is-kept). `job_finds` is not in the daily backup: reading every
employer brings it back.
An employer is never deleted, only switched off.

The object's own storage has the request it is doing, the adverts that still wait, and the robots.txt files of the last day. Nothing else.

## A Scrape Studio outside

Until 30 December 2026 Scrape Studio was a program of its own (`deepakshebani/scrape-studio`) that connected with a key. Nobody needs that any more. The door is still
there, for a tool of the team that has jobs or contacts of its own, and works beside the one inside: a waiting request goes to whoever takes it first, and here that is the one inside.
Everything from here on is the contract with such a tool. It always makes the call; nobody calls it.

This is version **4** of the contract ([below](#the-number-of-the-contract)). What to do when it has something new: [NEW-VERSIONS.md](NEW-VERSIONS.md).

### The key

An owner makes it with `POST /api/staff/agents` and `{"name": "...", "scope": "scraper"}` while logged in; the form under **Team > Keys for ApplyJet** makes only keys for the job
work. The key is shown once, works for 90 days, and the owners get an alert 14 days before it ends. A tool that makes its key itself shows the SHA-256 of it, and the owner sends that as
`code`: then no key is copied. A code counts once.

This key opens the routes on this page and the hiring-contact routes in [AGENT-LINK.md](AGENT-LINK.md). Every route about a customer
answers it with `403`, whatever it asks for. Send it as `Authorization: Bearer gha_...` over https.

### Jobs in: `POST /api/agent/jobs`

```json
{"event": "jobs", "jobs": [{"id": "greenhouse:acme:101", "title": "...", "company": "...", "url": "https://..."}],
 "gone": [{"id": "lever:globex:7", "how": "closed", "reason": "The page says the job is closed.", "url": "https://..."}],
 "read_since": "2026-12-23T09:30:00Z", "open": 1165}
```

At most **50 jobs and 50 gone** in one post, and 128 KB. Leave out the text of the advert: only the pay is read from it, it is not kept, and a post
that grows too long with it is refused (`413`). The webhook's `id`, `sent_at`, `project`, `part` and `parts` may stay in: they are ignored. A field of a job that is not
listed below is [kept in short](#a-new-field).

| Field of a job | Kept as | Rule |
| --- | --- | --- |
| `id` | up to 120 characters | Needed. Comes back in `rejected` |
| `title`, `company` | up to 160 | Needed |
| `url` | up to 2,000 | Needed, `https` only. Two links that differ only in tracking are the same job. One job is kept per address: an employer whose adverts all sit on one careers page shows as one job, so send each advert's own link where there is one |
| `verdict` | | Only `"true"` (or left out) comes in |
| `domain` | the employer's website | Joins the job to its hiring contacts. Left out for a job site's own address |
| `place`, `department`, `apply_url`, `found_on`, `system`, `agency` | as sent, tidied and shortened | The countries are worked out from `place` |
| `mode`, `type`, `pay` | codes and numbers | In the employer's own words. The way of working, the kind of contract and the pay as numbers are read from them. The words of the pay are kept only where they hold a number that could not be read |
| `way` | `remote`, `hybrid`, `office` or empty | What the advert itself says. Empty: it was read and does not say it |
| `posted`, `until`, `first_seen` | days | The newest come first: `posted`, else `first_seen`. A day before 2000 counts as none: "0001-01-01" is what a program writes when it knows no day |
| `first_posted`, `reposted` | days | When it was posted first, and when it was posted again. A later `posted` of the same advert counts as posted again by itself |
| `checked_at` | time | A later look alone is no change |
| `level` | `intern`, `graduate`, `junior`, `mid`, `senior`, `lead` or `head` | What the advert says. Empty when it does not say it |
| `speaks` | codes in groups, `de fr/nl` | The [languages](#languages) it needs besides English: every group, and of a group one is enough. `xx` is one it does not name. A code of three letters (`gsw`) counts as `xx` |
| `speaks_plus` | codes, `es it` | The languages that are only a plus |
| `needs_language` | codes with a space between them, `de nl` | The older field without groups: one of them is enough. Not needed when `speaks` is there |
| `written_in` | codes, `en` | The language of the text |
| `visa` | `offers` or `refuses` | What it says about sponsoring a work permit ([below](#what-counts-as-sponsorship)). Empty or left out when it says nothing |

`way` and the last six say what the advert says about itself. **Left out** (an older Scrape Studio) keeps what is known; **empty** (`""`) says that
the advert does not tell. A value that is not in the table counts as empty and never makes the job refused. Empty is never shown or
counted as a no.

`gone` says that a job is over: `how` is `closed` (the employer closed it) or `dropped` (it no longer counts). It is found by its
`url`. When a customer's role in the Apply queue has the same advert and is still to do, its row says "Advert closed" (only for
`closed`), until somebody sees the posting open again. A role closes by itself only when an owner turned on "Close a role nobody decided
when its advert is closed" (`team.autoClose`, off from the start), only for `closed` (also when the job was `dropped` before), and only while
nobody has decided it, made an application of it or holds it. Adverts that share the address to apply at close only the role with their own
title. **Put back** on the page undoes it for 24 hours, and after that whenever the advert is open again.

`read_since` is the time since when every source has been read. `open` is how many open jobs should be here now, without the refused
ones. Both are kept and not shown.

**Say "I was here" at least once a day**, also when there is nothing new: an empty post (`jobs: []`) with `read_since` and `open`.
After three days without a word the owners get an alert, as long as its key is live.

The Test button: `{"event": "ping"}` answers `{"ok": true, "contract": 4, "asks": [...]}` and changes no job.

#### The number of the contract

Send `"contract": 4` beside `event`. The answers to `jobs`, `ping` and `GET /api/agent/scrapes` have ours, also as `contract`. It is only said,
never asked for: with no number (version 1), a lower or a higher one, everything goes on, and each side uses what it knows. When yours is
higher than ours, an owner sees "Scrape Studio is newer" on Jobs found. Ignore what you do not know in an answer.

| Version | New |
| --- | --- |
| 1 | Everything on this page but what stands under 2. It sends no number |
| 2 | The number. Fields we do not know are kept in short and named to an owner |
| 3 | The wish `people`, and `ask` with a hiring contact |
| 4 | The fields `speaks`, `speaks_plus`, `way`, `first_posted` and `reposted`, and the reasons `no-job`, `over` and `too-old` |

It goes up by one when a field is added or changes its meaning. A field never disappears and never gets another meaning under the same
number.

#### A new field

Send it. Nothing has to be agreed first and no job is refused for it. What we do not know is kept with the job in short, under its own name:

- A name has letters, digits, `_`, `.` or `-`, begins with a letter and has at most 40 characters. At most 40 new fields of a job are looked at, and at most
  2 KB of them are kept.
- A value is kept as a text of at most 120 characters, a list with commas. A longer text than 300 characters, a mail address and a phone
  number are never kept, only the note that there was one. **Never send the text of an advert or a person's details this way.**
- A change in such a field alone does not count as a change of the job.
- A language, a level, a sponsorship value or a board (`system`) that we do not know is handled the same way. The part that we know is used.

An owner reads one line on Jobs found, for 14 days from the first time: "New from Scrape Studio: field remote_days, board teamtailor". The value
itself stands under the job as "Also said". The agents that prepare applications do not get it.

**To make it a real field:** 1. a line in the table above and one in the table of versions, and the number up by one; 2. a column in a new migration; 3. in
`server/scrape-studio.mjs` a line in `jfCheckJob`, `JF_FIELDS`, `JF_TOLD` and `JF_SELECT` (what the advert says about itself: one entry in `JF_FACTS` does
the first three), and `JF_CONTRACT`; 4. the page or `server/job-fits.mjs`, where somebody uses it; 5. a line in `server/check-scrape-studio.mjs`.
Values that came before stay in short until the job is sent again.

#### Seen open: `{"event": "seen"}`

```json
{"event": "seen", "links": ["https://acme.ie/jobs/101", "https://boards.greenhouse.io/globex/jobs/7"]}
```

After a run: the addresses of all jobs it saw open, as they were sent, at most **500** in one post (and 128 KB). The answer is
`{"ok": true, "received": 2}`, nothing else, so nobody outside learns which adverts matter here. A customer's role with one of these
adverts then counts as looked at and open, unless an owner turned off "Scrape Studio's look counts as advert open" (`team.studioOpen`). This is only
about roles that are on a list already. A new or changed job still comes with `event: "jobs"`.

#### The answer

```json
{"ok": true, "contract": 4, "counts": {"created": 12, "updated": 3, "unchanged": 35, "closed": 1, "dropped": 0, "rejected": 1},
 "rejected": [{"id": "x", "reason": "no-link"}], "asks": [{"id": 7, "kind": "search", "value": "Data Analyst", "place": "Galway", "askedAt": "...",
   "ask": {"look": ["sources", "companies"], "most": 200, "titles": ["Data Analyst"], "places": ["Galway"]}}]}
```

A post can be sent again as it is: nothing is doubled. Reasons in `rejected`: `no-id`, `no-title`, `no-company`, `no-link` (not https,
or no link), `not-checked` (the verdict is not "true"), `duplicate` (the same advert twice in one post), and `no-job`, `over` and `too-old`
([What is kept](#what-is-kept)). A refused job is not kept; do not send it again until it changed.

| Status | Meaning |
| --- | --- |
| `401` | The key is wrong, was revoked or has ended |
| `403` | The key does not open this |
| `413` | Too many jobs, or too much text. Send smaller posts |
| `422` | Something in the post is wrong; `error` says what |
| `429`, `5xx` | Try the same post again later |

#### The whole list

Normal posts carry only what is new, changed or gone. Send the **whole list** after a new connection, and when the team asks to read
everything again (`kind: "project"`). It repairs both sides: a job that closed while Scrape Studio was not there would otherwise stay
open here.

1. Take the time now. Put it in `full` in every post of this list.
2. Send every open job, 50 at a time.
3. Finish with `"full": "<the same time>", "end": true, "open": <all jobs of the list, without the refused ones>` (`jobs` may be empty).

`full.here` in each answer says how many jobs of this list have arrived. With `end`, and only when as many are here as `open` says,
every job that is not in the list is taken out (`dropped`). Otherwise nothing is taken out: send what is missing, then `end` again.
Jobs that came or changed after the time in `full` stay. A list that started earlier than another never undoes it.

### The team's requests: `asks`

The team asks in **Jobs found > Requests**. Waiting requests come with every answer of `POST /api/agent/jobs`, and from
`GET /api/agent/scrapes` (`{"asks": [...]}`), at most 20. Look there every 2 minutes; every 10 minutes works too.

| `kind` | `value` | `place` | Do this |
| --- | --- | --- | --- |
| `project` | empty | empty | Read every source of the project again, then send the whole list |
| `employer` | a website (`acme.ie`) or the https address of a careers page | empty | Add this employer to the project and read it |
| `search` | job titles, with commas | places, with commas, or empty | Search for these jobs, by `ask` when it is there |
| `contacts` | a website | empty | Find the hiring contacts of this employer and send them |
| `people` | empty | empty | Find people who hire, by [`ask`](#people-who-hire-kind-people), and send them |

A kind you do not know: answer at once with `{"state": "failed", "message": "not known here"}`. The team reads that message.

#### A search in full: `ask`

`value` and `place` are the short form, cut at 200 and 80 characters, for a Scrape Studio that does not know `ask`. When `ask` is there,
it is the whole request and the two are not needed. It has these fields and no others. A field that is left out is as the project has it.

| Field | Kind | Limit |
| --- | --- | --- |
| `titles` | list, always there | 1 to 60 job titles, each 2 to 120 characters |
| `similar` | true or false | also similar job titles |
| `places` | list | 40, each up to 120 |
| `levels` | list | `intern`, `graduate`, `junior`, `mid`, `senior`, `lead`, `head` |
| `ways` | list | `remote`, `hybrid`, `office` |
| `unsaid` | true or false | keep jobs that do not say their level or way of work |
| `days` | whole number | posted in the last 0 to 365 days, 0 is any time |
| `skills`, `need_skill` | list; true or false | 40, each up to 120; only jobs that name one of them |
| `skip` | list | 60, each up to 120: never titles with one of these words |
| `languages` | list | 20, each up to 40: only jobs in these languages |
| `employers` | list | 200, each up to 600: also these employers' own sites |
| `look` | list, always there | `sources` (the project's own list), `companies` (every company's own job board), `sites` (job sites). `sites` only when a person ticked it |
| `fresh` | whole number | 0 to 168: do not read a source again within so many hours |
| `most` | whole number, always there | 0 to 1,000 jobs, 0 is all |

The whole `ask` has at most 4,000 characters.

#### People who hire: kind `people`

New in version 3. The team asks for it in **Start outreach**. `value` and `place` are empty, and `ask` is the whole wish, with these fields and no others:

| Field | Kind | Limit |
| --- | --- | --- |
| `roles` | list | 20 words of job titles, each up to 80 ("HR Manager", "Talent Acquisition"). Left out: everybody who hires, and the inbox for applications |
| `companies` | list | 60 websites of employers (`acme.ie`) |
| `places` | list | 20 places, each up to 120. Employers there that you know, when there is no `companies`; else only people who work there |
| `most` | whole number, always there | 1 to 500 people |

`companies` or `places` is always there. Example:
`{"id": 12, "kind": "people", "value": "", "place": "", "ask": {"roles": ["HR Manager"], "places": ["Dublin"], "most": 100}}`

What to do:

1. Say `{"state": "taken"}`. Read only pages that the employer itself publishes: team, contact, careers, imprint. Never LinkedIn, Indeed, Glassdoor or a list of addresses somebody sells.
2. Take only work addresses that **stand on the page**. Never make one out of a name (`verification` is then `printed`), and never take a private address.
3. Send them through `POST /api/agent/contacts` as always, each with `ask` (the number of the wish), `source_url` (the page on which the address stands), `source_on` (the day you read it, `2026-12-26`), `country` (`IE`; nobody writes to another one yet) and the `title` as printed.
4. Say `{"state": "done", "found": 14, "message": "14 people at 9 employers."}`. `found` is how many were sent.

A person who said no is refused with `opted-out`, as always: do not send them again. Nothing about a customer is in a wish.

#### How it goes

`POST /api/agent/scrapes/<id>`:

| When | Send |
| --- | --- |
| You start | `{"state": "taken"}` |
| Now and then, at most every 15 seconds | `{"state": "taken", "done": 120, "total": 480, "message": "Reading employers"}`, the page shows "120 of 480" |
| It is over | `{"state": "done", "found": 14, "message": "14 open jobs fit, 3 of them new."}` or `{"state": "failed", "message": "..."}` |

The team reads the message, so write it in plain words (up to 300 characters). `409` means that the request was cancelled or is over:
stop. What was found until then stays and is sent. A request that is not taken keeps coming. One that was taken and has not been heard
of for 24 hours comes again.

**Again on weekdays.** A search or a full read can repeat: at 06:30, or at 06:30 and 13:00, Irish time, Monday to Friday. A person
turns that on for one request; it is off from the start. The clock is here: at its time the same request is waiting again, with the same
number, and Scrape Studio does it like any other. It is not told that it repeats. Whoever asks for the same thing in between gets it now, and
the repeat goes on.

A request has what to look for and when it was asked, never who asked, for whom, or that it repeats.

### Hiring contacts

They come through `POST /api/agent/contacts`, with the do-not-contact list back from `GET /api/agent/contacts/optouts`
([AGENT-LINK.md](AGENT-LINK.md)). Send the do-not-contact list first, in both directions. Send `country`, `source_url` and `source_on`
with each one, and `ask` when a wish for people found them: the email says where the address is from, and without them nobody writes to that person. Emails leave only from
the customer's own job mailbox, in a round that a teammate looked at and started (**Hiring contacts**).

### Jobs out: `GET /api/agent/jobs`

To read the list from outside. The agent that prepares applications does not: it takes the roles from each customer's list, so the stops below and
the setting "Jobs found" count for every job. `?status=open|closed|dropped|all` (open when left out), `&since=<ISO time>`, `&after=<id>`,
`&limit=1..300`. The answer is `{"jobs": [...], "next": {"since": "...", "after": 123} | null}`, oldest change first. To follow the
list, keep the last `next` or the `updatedAt` of the last job, and ask with `status=all`: a closed or dropped job comes again with its
new status. `byHand` is true for adverts on LinkedIn, Indeed and Glassdoor: only a person applies there.

A job here is a line in a list, not a match. It becomes a customer's role when a team member adds it, or by itself with the setting "Add".
