# Agent link and activity log

Apply Desk agents (Claude Code on a team computer, folder `apply-desk/` in this repo) find jobs, tailor CVs with an ATS Hound score,
apply on employer portals, track outcomes and score LinkedIn profile rewrites for each person. They sync every step to
GradHarbour through `/api/agent/*` (server/agents.mjs). Every change by anyone is in the activity log with a tracking ID.

## Data rules

1. **One email, one person.** `candidates.email` is unique (case-insensitive, migration 0018). A second sign-in method
   with the same verified email opens the existing person (`canonicalUser`), so data never splits across two ids.
2. **One person per call.** Every agent call names the person by candidate id **and** email. A wrong pair, or a person
   who does not exist, gets the same `404 No person with this candidate id and email.`
3. **One agent per person per step.** Steps: `find` (matches), `tailor` (CVs), `apply` (applications), `track`
   (outcomes). An agent must hold the step's lease for that person before it writes. Leases last 60 to 3600 seconds
   (default 900) and can be renewed by the holder; an expired lease can be taken by any agent.
4. **One record key, one write.** Every record has a 32-character lowercase hex key. Sending the same key again returns
   the first result (`duplicate`) and changes nothing. A key used for another person or kind is refused. Keys are
   checked across both ledgers: `agent_records` (matches, CVs, applications, statuses) and `agent_records_extra`
   (closed jobs and deliverables, migration 0022).
5. **One job, one match, one application, per person.** Links are compared by a canonical key: tracking parameters
   removed (`utm_*`, `gh_src`, `lever-*`, `source`, `src`, `trid`, `trk`, `trkinfo`, `trackingid`, `refid`, `fbclid`,
   `gclid`, `msclkid`, `mc_cid`, `mc_eid`, `_hsenc`, `_hsmi`), host case and `www.`, parameter order, trailing slash and
   plain `#anchors` ignored. Parameters that can carry a job id (`gh_jid`, `id`, `jobId`, `ref`, ...) are kept. A job
   the application engine is already handling for that person is refused.
6. **The exact CV our team approved.** Each tailored CV is stored with the SHA-256 of its file, its ATS Hound
   score and, when sent, the ATS report (the breakdown and the missing keywords). A new CV sends the job back to
   our team for approval. An application must send the SHA-256 of the CV it
   used, and it must equal the approved version's hash.
7. **Consent.** New work (`find`, `tailor`, `apply`, deliverables) needs the person's application service on
   (`active`). Outcomes (`track`: statuses, employer emails and closed jobs) may still be synced while it is paused. Nothing is accepted
   for a person who withdrew or asked for deletion. Deleting a person removes their agent records (both ledgers),
   leases and deliverables and takes their identity out of the activity log.
8. **Paid services.** New work also needs a live paid service that covers it (Operations > a customer > Services,
   `customer_services`, server/service-access.mjs): live means given, not removed, and not past its expiry date (Irish
   dates). Finding jobs (`find`, `match`) needs Application support or Job search. Tailoring a CV for a job and applying
   (`cv`, `application`, the `apply` lease) need Application support. Deliverables: `cv` needs CV Rewrite or the Career
   Launch Package, `linkedin` LinkedIn Profile Optimisation or the Career Launch Package, `cover-letter` Application
   support or the Career Launch Package, `interview` Interview preparation or the Career Launch Package. The `tailor`
   lease needs any of these. When the last covering service expires, or an owner removes it, new work stops at once
   with a `409` that names the services it needs; outcomes (`status`, `email`, `close`) are still accepted, so nothing
   already sent is lost. The roster lists only people with a live service, and the roster and context give each live
   service with its end date.
9. **Past applications.** An application sent before the person joined (Apply Desk's own records, or a job hunt the
   team ran before their account existed) is an `application` with `past: true`. It must be dated on or before the day
   the person joined (`joinedOn` in the context), so it can never replace the approval later applications need. It
   needs the match, the person's service on and Application support live. The job counts as approved on the day it was
   sent; the status and its date go in as they happened, so the person's timeline shows real dates. The activity log
   marks it `Past application imported (sent YYYY-MM-DD)`.
10. **Closed jobs.** A job the employer closed before anyone applied is sent as `close`. The person then sees it as
   closed for 14 days, with nothing to do. Nobody can approve or decline it, upload a CV for it or record an
   application for it. A job that already has an application stays open: send its outcome as a status.
11. **Team-only detail.** Apply Desk's fit, the ATS breakdown, the cover-letter flag and the reason a job closed are
   shown to the team only (the Operations pipeline, the person's drill-down and the CRM export). The person's own page
   has the job, its steps, the CV and the cover letter that were sent and the evidence link, never a score, a missing
   keyword or a note. The `notes` of a match and of an application are not on that page, but they are in the copy of
   their data the person can download, so never put the fit there.

## Keys

The owner creates a key in **Operations > Team > Apply Desk agents** (name: 2 to 40 of `a-z 0-9 -`, starting with a
letter). The key (`gha_` + 43 characters) is shown once; only its SHA-256 is stored. Revoking stops it at once and
frees its leases. Admins can see the list; only the owner creates or revokes.

**What it opens** is chosen when the key is made. *Customers' job work* opens every route below. *Scrape Studio only* opens jobs, scrape
requests and hiring contacts; every route about a customer answers it with `403` ([SCRAPE-STUDIO.md](SCRAPE-STUDIO.md)).

On the agent computer, keep the key outside every repo, in `%USERPROFILE%\.gradharbour\agent.env`:

```
GRADHARBOUR_URL=https://<site>
GRADHARBOUR_AGENT_KEY=gha_...
```

Send it on every call as `Authorization: Bearer gha_...`. Agent routes need no browser origin and pass the pilot
access gate (they check their own key).

## Routes

| Route | Body | Answer |
| --- | --- | --- |
| `GET /api/agent/roster` | | `{weekStart, parallel, people:[{candidateId,email,name,weeklyGoal,appliedThisWeek,services,autopilot,dailyCap,builtToday}], leases:[{candidateId,stage,agent,expiresAt}]}`. Only people with the service on, a live paid service and no deletion request. `services` is `[{service,label,expiresOn,daysLeft}]`, the soonest end first. `autopilot` is true only while the team's Apply Desk switch is running for the person; `teamDecides` is true when the team holds the customer's standing OK; `dailyCap` is the most applications a day (default 12); `builtToday` counts the tailored CVs agents synced for the person today (Irish date). `parallel` (1 to 8, default 4) is how many customers one run works on at once; the owner sets it. |
| `GET /api/agent/people/:candidateId` + header `X-Candidate-Email` | | `{person:{candidateId,email,name,mode,deleting,joinedOn,services,linkedin}, profile, preferences, form, matches, applications}`. `form` is the customer's own answers from the service form (city, visa, sponsorship, phone, notice, pay, employers to skip and their saved answers); `{}` when there are none. The run reads these first (audit item 38). `joinedOn` is the Irish date the person's account was made; `services` is their live paid services, `[{service,label,purchasedOn,expiresOn,daysLeft}]`. `linkedin` is the person's saved LinkedIn profile link or null. Each application has `updates`, the employer emails already recorded for it, newest first: `[{category,sender,subject,receivedAt,source}]`. `matches` has the `approvals.json` shape plus `reviewCvSha256` and `reviewCvAtsScore`, and `declineReason` on a role the team declined with a reason (`level`, `field`, `location`, `employer`, `pay`, `permission`, `language`, `other`): the run ranks similar roles lower (audit item 56). For a person asking for deletion only `person` is returned. |
| `GET /api/agent/knowledge` | | `{knowledgeVersion, entries:[{id,kind,topic,service,title,question,answer,short,publishedAt}]}`. The published library entries that have **Agents** ticked, with live values filled in. `service` is a catalogue id or null. An entry with a value the site cannot fill is left out. No customer data. |
| `POST /api/agent/leases` | `{candidateId,email,stage,seconds?}` | `{lease:{candidateId,stage,agent,acquiredAt,expiresAt}}`, or `409` naming the holder and expiry. A new `find` lease starts one customer run and counts against the owner's daily cloud run limit (Operations > Settings > AI spend caps, 50 by default, per Irish day); a renewal does not count. Past the limit: `429` with the reason, and no lease. |
| `POST /api/agent/leases/release` | `{candidateId,email,stage}` | `{released:true}` (only your own lease is removed). |
| `POST /api/agent/sync` | `{schema:"gradharbour.applydesk.push.v2", records:[...]}`, 1 to 50 records, best sent 6 at a time (see below) | `{schema, results:[{key,kind,state,id?,status?,error?}]}`, one result per record, in order. |
| `GET /api/agent/people/:candidateId/connections` + header `X-Candidate-Email` | | `{connections:[{site,label,host,status,loginEmail,attentionReason}]}`: that one customer's job accounts (job email first; empty for a person asking for deletion). Never a password: a person reveals it in Operations. Looked up only by that customer's id and email; anything else is 404. |
| `GET /api/agent/people/:candidateId/cv` + header `X-Candidate-Email` | | The base CV the customer uploaded (the PDF bytes, `Content-Security-Policy: default-src 'none'; sandbox`), so the run can build its facts from the form and the CV. Only for a person on the roster whose `autopilot` is true. Anything else (wrong email, another person, switch off, no CV) is the same `404 {"error":"No CV on file."}`. Each read is one activity-log row, `Base CV read`. Never keep the file. |
| `POST /api/agent/runs` | `{candidateId,startedAt,finishedAt,found,dropped,built,avgAts,errors,costCents?}` | `201 {id}`. `costCents` (optional, whole euro cents, 0 to 100000) is what the run cost when it knows: recorded spend for the weekly founder report. One run's summary for one customer, shown in the customer's window. `startedAt` and `finishedAt` are ISO times (finish not before start); `found`, `built` are whole numbers; `dropped` is `{fit,ats,closed,"job-board",duplicate,language,"right-to-work"}` counts (`language`: roles dropped because they need a language the customer has not named; `right-to-work`: roles closed to the customer's permission) (any subset); `avgAts` is 0 to 100; `errors` is up to 20 strings of up to 200 characters. `checkedOpen` (up to 100 match ids) and `checkedOpenUrls` (up to 100 https job links, matched like sync records) name the postings the run read as still open: a team member may take those roles for the next 24 hours (QA G13; `autopilot.py route --folder --job-id` notes them and `report --folder` sends them). Only the person's own jobs are marked; an unknown link is skipped. Only counts and short reasons, never CV or job text. `422` for a wrong shape, `404` for an unknown person. |
| `PUT /api/agent/cv` | the PDF, with headers below | `201 {state:"created",id,sha256,atsScore,atsReport}` (`atsReport` is `true` when a report was stored) or `200 {state:"duplicate",id}`. |
| `POST /api/agent/cv/:id/cover-letter` | `{candidateId,email,text}`, `text` 1 to 6000 characters | `201 {state:"created",id}` or `200 {state:"duplicate",id}` for the same text. The cover letter the run wrote for that tailored CV (audit item 42); the cloud apply fills it into the form's cover letter box. Only for a version this agent uploaded for this person, under the tailor lease. `422` for empty or too long text, `404` for a version that is not this agent's for this person, `409` once the job's application is recorded. The person sees it on their page once it was sent: the application has `coverLetter: true`, or the letter was typed into a form that was submitted. |
| `POST /api/agent/cv/:id/docx` | the Word (.docx) copy of that CV version, raw body, `Content-Type: application/vnd.openxmlformats-officedocument.wordprocessingml.document`, headers `X-Candidate-Id`, `X-Candidate-Email`, `X-Content-SHA256`, optional `X-Filename` | `201 {state:"created",id,sha256,filename}` or `200 {state:"duplicate",...}` for the same file again. Founder rule (15 Dec 2026): application forms get the tailored Word CV; the cloud apply sends it in place of the PDF. Only for a version this agent uploaded for this person, under the tailor lease and the same service rules as the CV. Up to 2 MB, a zip whose central directory lists `word/document.xml`, matching the SHA-256 (`415`, `413`, `422` otherwise). `409` for a different Word file on the same version (upload a new tailored CV instead) or once the job's application is recorded; `404` for a version that is not this agent's for this person. Stored as `candidate-cv-docx/<id>`, apart from the PDF. |
| `POST /api/agent/contacts` | `{contacts:[{email,full_name,title,company,company_domain,kind,verification,source,do_not_contact,opted_out_at,company_size?}]}`, at most 200 | `{results:[{email,state,reason?,removed?}],counts}`. Hiring contacts from the DSM Ops Console or Scrape Studio, only one of them at a time (server/applydesk-contacts.mjs). `kind`: hr, talent, hiring-manager, inbox, other; `verification`: printed, vendor, pattern, unknown. Refused, never stored: personal webmail, an address not at the company's own domain, a one-person firm, an address on the do-not-contact list, the address of anybody who was deleted here or erased in Contacts, unless `kind` is inbox: that is the company's, so it is stored without `full_name` and `title` (the last two answer `opted-out`, with `removed` when an older copy was stored). A record with `do_not_contact` true or an `opted_out_at` puts the address on the do-not-contact list for good and removes any copy. One audit entry a batch, counts only. |
| `GET /api/agent/contacts/optouts?since=<ISO time>` | | `{optouts:[{email,opted_out_at,source}],next}`, 500 a page, oldest first: the do-not-contact list, for the sender to honour. |
| `GET /api/agent/jobs?status=&since=&after=&limit=` | | `{jobs:[...],next}`: the jobs Scrape Studio found, oldest change first ([SCRAPE-STUDIO.md](SCRAPE-STUDIO.md)). No customer data. A job is not a match until it is synced as one. |
| `POST /api/agent/jobs`, `GET /api/agent/scrapes`, `POST /api/agent/scrapes/:id` | | For Scrape Studio: jobs in, the team's requests out, and how each went ([SCRAPE-STUDIO.md](SCRAPE-STUDIO.md)). |

`state` is `created`, `updated` (status), `duplicate` (already there: same key, or same job for that person) or
`rejected` (with `status` and `error`; nothing was written). A rejected record can be sent again with the same key
after the cause is fixed.

One call may ask the database 50 questions (the Cloudflare Free plan), and one record can need up to nine. ApplyDesk sends
six at a time, which normally fit. In a longer call the first records are saved and each one there was no
room for comes back as `rejected` with `status` 503 and "This call is full. Send this record again with the same key."
Nothing is wrong with that record: send it again at once. A 503 is the only `rejected` answer that needs no fix.

`knowledgeVersion` is also on the roster and person answers. It changes when an owner publishes, archives or rolls back an entry, or when a release changes the code facts: fetch the library again then. It does not change when an owner edits booking hours, support hours or the number, so also fetch the library at the start of each run.

### Records

Every record: `key`, `kind`, `candidateId`, `email` and, for every kind except `deliverable`, `url` (the job advert,
https).

| kind | lease | fields |
| --- | --- | --- |
| `match` | find | `company`, `role`, `location` (required), `notes` (the person reads them), `source` (where the run found it, up to 40 characters: `Greenhouse`, `Ashby`, `Lever`, `Workday`, `Workable`, `Personio`, `LinkedIn`, `Indeed`, `Firecrawl`, `Career page`; another name is kept as `Other`; for the team's results by source, audit item 56), `fit`, `route` (https link where the application is made), `needsPerson` (`captcha`, `sign-in`, `account`, `code` or `unreadable`: why an agent cannot finish applying). For a person whose `autopilot` is true, a new match also gets a row in the Apply queue, state `ready-to-decide`, holding `needsPerson` as its reason and `route`. A wrong `needsPerson` or a `route` that is not https is `422`. A job already matched (`duplicate`) changes nothing. |
| `application` | apply | `cvSha256` (required), `submittedOn` (YYYY-MM-DD, default today), `evidenceUrl` (https), `notes`, `followUpOn`, `coverLetter` (`true` or `false`; left out means not recorded) |
| `application` with `past: true` | apply | A past application (data rule 9). `submittedOn` (required, from 2020-01-01 to the person's `joinedOn`), `status` (default `submitted`), `statusOn` (required with any other status: the date of that outcome, from `submittedOn` to today), `cvSha256` (required when a CV was uploaded for the job, and must be that CV; left out when none was kept), `evidenceUrl`, `notes`, `coverLetter`. `409` when the job was declined or closed. Answers `created`, or `duplicate` when the job already has an application. |
| `application` with `appliedBy: "customer"` | apply | The person applied to this job on their own (QA G14, such as the Accenture case). Needs the match, but no team approval and no tailored CV. `submittedOn` (required, from 2020-01-01 to today), `cvSha256` (optional: only when they used the CV uploaded for this job, and must be that CV), `evidenceUrl`, `notes`. The role counts as decided, its Apply queue row moves to Applied, and the person sees "Applied by you", the team "Applied by the customer" (`appliedBy` on applications: `customer` or `team`). `409` when the job was declined or closed; `422` with `past`. Answers `created`, or `duplicate` when the job already has an application. `autopilot.py self-applied` sends it. |
| `status` | track | `status` (`submitted`, `interview`, `offer`, `rejected`, `withdrawn`), `notes` (added under the existing notes with the date), `followUpOn` |
| `email` | track | An email from the employer about an application, read in the person's job-search mailbox. `category` (`received`, `assessment`, `interview`, `offer`, `rejection`, `info`; required), `from` (the sender, up to 200 characters), `subject` (up to 200 characters), `receivedOn` (YYYY-MM-DD, required, not in the future and not before 2020). `404` when the person has no application for `url`. Answers `created` with the update's id, or `duplicate` for a key already used. A change of stage, such as an interview, is sent apart as a `status`. |
| `close` | track | `reason` (up to 200 characters, for the team). Answers `updated`, or `duplicate` when the job is already closed; `404` without a match, `409` when the job has an application. |
| `deliverable` | tailor | `service` (`cv`, `linkedin`, `cover-letter`, `interview`), `status` (`not_started`, `in_progress`, `delivered`), `score` and `scoreBefore` (whole numbers, 0 to 100), `detail`, `note` (up to 1000 characters), `fileUrl` (https), `profileUrl` (`linkedin` only: the person's LinkedIn profile link, such as `https://www.linkedin.com/in/name`; saved as their link, which the person and the team see). No `url`. Answers `updated` with id `<candidateId>:<service>`. |

`fit` is Apply Desk's own view of a match, for the team: `{score, verdict, flags}`, with `score` a whole number from 0
to 100, `verdict` up to 40 characters and `flags` up to 10 strings of up to 160 characters.

`detail` holds the points of each part of a rubric, such as the 12 parts of the LinkedIn profile score:
`{parts:[{id, label, max, before, after}]}` with 1 to 20 parts. `id` matches `^[a-z][a-z0-9_]{0,39}$`, `label` is up
to 60 characters, `max` is 1 to 100, and `before` and `after` are 0 to `max` or null. A note, file link, score or
detail left out of a deliverable keeps the saved one.

### CV upload headers

`Content-Type: application/pdf`, `X-Record-Key`, `X-Candidate-Id`, `X-Candidate-Email`, `X-Job-Url` (a job already
synced as a match for that person), `X-Content-SHA256` (of the exact file), `X-ATS-Score` (ATS Hound overall, 0 to
100), `X-Filename` (percent-encoded). Needs the `tailor` lease. Maximum 5 MB.

The server enforces the run's rules (audit item 47):
- A new tailored CV must score 85 or more on ATS Hound (`422`). `X-Past-Application: true` marks the CV that was really sent for a past application; it skips the floor and the cap. Any other value is `422`.
- At most the person's daily cap of tailored CVs a day (Irish date; `dailyCap` on the roster, default 12). One more is `429`.
- A job the team already approved keeps its CV (`409`, audit item 40). A new CV would undo the team's decision.
- A new (not past) `application` record whose CV scores under 85 on ATS Hound is `409`.

`X-ATS-Report` (optional): the ATS Hound report as base64url JSON without padding, up to 8000 characters. Its
`overall` must equal `X-ATS-Score`. These fields are kept, each checked; anything else is dropped. A wrong report gets
`422` and nothing is stored.

| field | shape |
| --- | --- |
| `overall` | the score, equal to `X-ATS-Score` |
| `technical`, `abilities`, `other` | `{pct, got, total}`: whole numbers, `pct` from 0 to 100 |
| `title` | `{detected, inCv}`: the job title found in the advert (up to 120 characters) and whether the CV has it |
| `degree` | `{ok, note}`: whether the degree asked for is met, and a note of up to 200 characters |
| `audit` | `{score, verdict}`: the CV audit's score (0 to 100) and verdict (up to 40 characters) |
| `pages` | the CV's page count (0 to 50) |
| `humanize` | how many phrases the audit asks to rewrite (0 to 1000) |
| `missing` | up to 40 advert keywords the CV lacks, each up to 80 characters; the first 20 distinct ones are kept |

### Record keys (Apply Desk)

`sha256("v2|" + candidateId + "|" + kind + "|" + canonical link + extra)[:32]`, where extra is `|<cv sha256>` for a CV
`|<status>` for a status and `|<Message-ID>` for an employer email (the email's own Message-ID header), and empty for a match, an application or a closed job. A deliverable has no link:
`sha256("v2|" + candidateId + "|deliverable|" + service + "|" + content)[:32]`, where content is the SHA-256 of the
record's JSON without its key (keys sorted, no spaces), so a new score gets a new key. Any stable 32-hex key works;
these make re-runs land on the same keys.

### Ids in records, and a service that ends

A record may carry `matchId`, `cvId` or `applicationId`, and a CV upload may carry `X-Match-Id`. Each must belong to the
person the record names (by id and email). Another customer's id, or one that does not exist, is `404` and nothing is
written, so one run working on two customers cannot mix them up.

When a person's last covering paid service ends (or is removed) while a run holds a lease for them, the next write
(a sync record that is new work, or a CV upload) is refused with `403`; taking a lease is still `409`. The person is
off the roster at once. Outcomes (status, close, email) are still recorded.

## The autopilot run

The scheduled cloud routine (`apply-desk/AUTOPILOT.md`, every 2 hours) uses these routes through `apply-desk/autopilot.py`
(commands: `roster`, `workers`, `prepare`, `route`, `guard`, `report`, `cleanup`; its header lists them). The roster fields
`autopilot`, `dailyCap` and `builtToday` decide who is worked on: only people whose `autopilot` is true and
whose `builtToday` is under `dailyCap`, the lowest share of the cap built first, at most `parallel` at once, skipping anyone another agent holds a
lease for. `prepare` reads the base CV (`GET /api/agent/people/:candidateId/cv`) into the customer's own folder under the OS
temp folder (never inside a repo); `guard` refuses a record that is not that folder's customer; `report` sends the run summary
(`POST /api/agent/runs`); `cleanup` deletes the folder. The run never approves, submits, signs in or types a password or code.

## Order of a sync

1. Read the person's context (checks id + email, mode, approvals).
2. Take the leases needed. Keep each lease shorter than the work and renew it for long runs.
3. Push in order: matches, CVs, applications (past ones too), statuses, employer emails, closed jobs. Deliverables can go in any sync. Update the
   local tracker only from `created`, `updated` and `duplicate` results.
4. Release the leases.

## Activity log

Table `staff_activity` (migration 0019). One row per major change or sign-in: `tracking_id` (`T<yymmdd>-<8>`, UTC
date), `actor_kind` (`customer`, `staff`, `agent`, `system`, `visitor`), actor id and email, action, subject,
`candidate_id` (whose data) and `occurred_at` (UTC). Rows written before 0019 have ids like `T261201-L000002A`.

- Customers: account opened, profile, job preferences, CV upload or delete, an application stopped, support
  message, session booked, application service settings, draft, mailbox, deletion request.
- Team: every staff change (matches, applications, CVs, access, agent keys, messages, leads, deliverables, engine
  switches, deletions) and CV downloads.
- Agents: their matches, CVs, applications, status changes, closed jobs and deliverables (actor `agent:<name>`).
- Website: messages, bookings, fit checks, CV check requests, intro calls, early access sign-ups (no form content).
- System (the platform's own jobs): `system:engine` logs applications the engine submits, emails it sends to an
  employer, employer updates it reads and provider withdrawals; `system:mail` logs each email sent to a customer
  (welcome, application emails, digests, the weekly and monthly reports).
- Sign-ins and sign-outs: with Google sign-in when they happen; with the hosting platform's sign-in the first visit in
  12 hours counts as the sign-in. Staff rows show the role.

Search it in **Operations > Team > Activity log** by tracking ID, email, action or id, filtered by who; 50 rows a page.
`GET /api/staff/activity?q=&kind=&before=` (owner and admins).

## Before deploying

1. Duplicate emails must be merged first. This must return no rows:
   `SELECT lower(email), COUNT(*) FROM candidates GROUP BY 1 HAVING COUNT(*) > 1;`
   For each pair, keep the id that has the data, move rows from the other id, then delete it.
2. Apply migrations 0017, 0018 and 0019 to D1, then deploy the worker.
3. Weekly and monthly reports need the scheduler running and the mail sender configured (`docs/CRM.md`). The scores of
   the CVs are for the team: Operations shows them, a customer's page and reports do not.
4. Migration 0022 adds the ATS breakdown, fit, closed jobs, cover-letter flag and deliverable scores. Export the
   database, apply 0021 and 0022, then deploy the worker. A worker without 0022 refuses `close` and `deliverable`
   records (`422`; send them again with the same keys after the deploy) and ignores `fit`, `coverLetter` and
   `X-ATS-Report`.
