# Agent link: Apply Desk side

Apply Desk talks to GradHarbour only through the agent API. The server contract (routes, records, keys, leases, data
rules) is `docs/AGENT-LINK.md` at the root of this repo (from this folder: `../../docs/AGENT-LINK.md`). This page is the
set-up and the routine on an agent computer.

## Set-up (once per agent)

1. The owner creates one key per agent in **Operations > Team > Apply Desk agents** (name like `desk-1`). The key
   (`gha_` + 43 characters) is shown once.
2. Put it in a file **outside every repo**:
   - one agent on the computer: `%USERPROFILE%\.gradharbour\agent.env`
   - several agents on one computer: one file each, `%USERPROFILE%\.gradharbour\agents\<name>.env`, and run every
     command with `--agent <name>` (or set `GRADHARBOUR_AGENT=<name>` in that agent's shell).

   ```
   GRADHARBOUR_URL=https://<site>
   GRADHARBOUR_AGENT_KEY=gha_...
   ```

   The environment variables `GRADHARBOUR_URL` and `GRADHARBOUR_AGENT_KEY` win over the files. A key file inside this
   repo is refused, a key that is not `gha_` + 43 characters is refused, the URL must be https (http only for a test
   server on 127.0.0.1 or localhost), and the key is never printed or logged.
3. Each client's `profile.md` needs `platform_candidate_id` and `email`: the person's GradHarbour candidate id and the
   email they sign in with. Both must match the platform, or nothing is synced for them.
4. Check: `python push/sync.py --roster` lists the people with the service on and a live paid service, their paid
   services and end dates, their week and who holds which lease.

## Routine (per client)

| Step | Command |
|---|---|
| 1. Find | `python find_jobs.py <client>` |
| 2. Tailor | `python tailor.py prep <client> <job_id>`, write `resume.md`, `python tailor.py build <client> <job_id>` until PASS |
| 3. Sync | `python push/sync.py <client>`: new matches and tailored CVs (PDF + ATS Hound score and report) go to the platform |
| 4. The team decides | a named team member approves the job and that exact CV on the Apply queue |
| 5. Apply | `python apply.py list <client>` (READY roles), apply in Chrome, then `python apply.py log <client> <job_id> --confirmation "..."` |
| 6. Sync | `python push/sync.py <client>`: applications go up; this also releases the apply lease |
| 7. Track | `python apply.py outcome <client> <job_id> interview\|offer\|rejected\|withdrawn`, then `python push/sync.py <client>` |
| Closed role | `python apply.py close <client> <job_id> --reason "..."`, then `python push/sync.py <client>` |
| Past application | a status.csv row with `past` = `yes` (see Records), then `python push/sync.py <client>` |
| Applied on their own | `python autopilot.py self-applied <candidate_id> <email> <job url> --on YYYY-MM-DD [--notes "..."]` (the job must already be a match; no approval or CV needed) |
| Employer email | a row in `clients/<client>/emails.csv` (see Records), then `python push/sync.py <client>` |
| LinkedIn | `python linkedin.py start\|deliver <client>`, then `python push/sync.py <client>` (steps: `CLAUDE.md`) |

A client folder outside `clients/` (the cloud run's temp folder): `python push/sync.py --base <parent folder> <folder name>`; `apply.py` takes the same `--base`. All clients at once: `python push/sync.py --all`. See first, send nothing: add `--dry-run`. Mondays: sync first, then
`python weekly.py` (it counts approvals only when they are under an hour old).

## What sync does

- Reads the person's context and stops if the platform answers for another id or email, if they asked for deletion
  or withdrew. It prints the service mode, the day they joined (`joinedOn`) and their live paid services with end
  dates. While the service is paused or off only outcomes, employer emails and closed jobs go up.
- New work needs a live paid service (contract data rule 8): matches need Application support or Job search; CVs,
  applications (past ones too) and the apply lease need Application support. When the person has no live paid
  service, sync holds new work back locally and says so; outcomes, employer emails and closed jobs still go up. When
  the platform refuses a record or a lease with `409 no live paid service`, the run reports it as held back with the
  server's reason, marks nothing and sends it again next run (the team gives or renews the service in Operations >
  the customer > Services).
- Takes only the leases it needs: `find` for matches, `tailor` for CVs and deliverables, `apply` for applications,
  `track` for outcomes, employer emails and closed jobs. A step another agent holds is skipped and reported; those records wait for
  the next run. Every lease it took is released at the end, also after an error.
- Pushes matches, then CVs, then applications (past ones too), then outcomes, then employer emails, then closed jobs,
  then service deliverables. A CV, an application or a close waits until the platform has taken its match; a past
  application also waits for its CV when the row has one; an outcome and an email wait until the platform has
  taken the application. Six records per call, because one call may ask
  the database only 50 questions. A record the server had no room for (`rejected`, 503) is sent again in the next call
  of the same run.
- Marks status.csv `synced` (emails.csv `synced` for emails, `sync/deliverables.json` for deliverables) only from
  `created`, `updated` and `duplicate`. A past application the platform created also marks its outcome as taken. A `rejected` record is reported with the server's error, never marked, and is sent again next run with
  the same key.
- Saves `clients/<client>/approvals.json` from the platform and logs the run in `clients/<client>/sync/<UTC time>.json`.

It refuses to send: a CV that is not the scored PDF in `clients/<client>/jobs/<job_id>/` (SHA-256 must equal
status.csv and audit.json, keyword match at least `core.ATS_FLOOR` = 60 (any score from 0 to 100 for a past application's CV, which records what
was sent), a complete PDF up to 5 MB); a CV the platform already has (a second upload
would send the job back to the team for a decision); a CV for a job the platform says is closed; a deliverable file
the platform would refuse (the report gives the reason); records for a client folder whose person another folder also
names; `demo-*` clients to anything but a local test server. One sync per client folder at a time (`sync.lock`).

## Records and who sees what

The client reads a match's notes on the website, so Apply Desk sends none. Sync cuts or checks every field to the
platform's limits before it sends it; lengths count as the platform counts them (UTF-16 code units).

- **Match**: company, role and location (each up to 160 characters) and `fit`, which only the team sees:
  `{score, verdict, flags}` with a whole-number score from 0 to 100, a verdict (Strong fit from 80, Good fit from 65,
  Fair fit from 50, otherwise Weak fit) and up to 10 flags of up to 160 characters each, from `find_jobs.py`.
- **CV** (`PUT /api/agent/cv`): the PDF with `X-ATS-Score` and `X-ATS-Report`. The report is compact UTF-8 JSON in
  base64url without padding, at most 8000 characters, and its `overall` must equal `X-ATS-Score` (otherwise sync
  sends nothing for that CV). Fields, each left out when `audit.json` lacks it: `overall`; `technical`, `abilities`
  and `other`, each `{pct, got, total}`; `title` `{detected (up to 120 characters), inCv}`; `degree` `{ok, note (up
  to 200)}`; `audit` `{score, verdict (up to 40)}`; `pages` (0 to 50); `humanize` (the number of humanise findings);
  `missing` (the advert's skill keywords the CV lacks: technical first, then abilities, the most used in the advert
  first, no repeats ignoring case, each up to 80 characters, at most 20). The client sees the score and the missing
  keywords; the breakdown is for the team.
- **Word CV** (`POST /api/agent/cv/<cv id>/docx`): founder rule (15 Dec 2026), application forms get the tailored
  Word CV, not the PDF. Right after a CV's PDF goes up (or for a PDF the platform already holds), sync sends the
  `.docx` that `tailor.py build` wrote next to it (same stem) to that CV version, with its SHA-256. It must be a
  complete .docx of up to 2 MB. status.csv `synced` gets `docx=<key>` (keyed on both files' SHA-256), so the same
  pair is never sent again; a new PDF or a new .docx goes again. Nothing goes for a job whose application is
  recorded or that the platform closed. A Word file the platform would refuse is held back (the PDF still goes);
  with no .docx the cloud apply uses the PDF.
- **Application**: the approved CV's SHA-256, the day it went in (Dublin time), the confirmation, an https evidence
  link, the follow-up day and `coverLetter` (true when a cover letter went with it; the team only).
- **Past application** (`kind: "application"` with `past: true`; contract data rule 9): for a job the person applied
  to before they joined GradHarbour. status.csv row: `past` = `yes`, status `applied`, `interview`, `offer`,
  `rejected` or `withdrawn`, `submitted_at` (the day it went in, Irish date or ISO time), `status_on` (the date of
  the outcome; needed with any status but `applied`), and `cv_file` + `cv_sha256` + `ats_score` when the CV that
  was sent is kept (the PDF in `jobs/<job_id>/`, with `audit.json` holding its SHA-256 and ATS Hound score). Sync
  sends the CV first, then `{past: true, submittedOn, status, statusOn, cvSha256, notes, evidenceUrl, coverLetter}`.
  The record carries the outcome, so no separate status record follows it; a later change of outcome goes up as a
  normal status. Held back locally: `submitted_at` missing, before 2020 or after the person's `joinedOn` (send it as
  a normal application once the team approves it); `status_on` missing, before `submitted_at` or in the future; a CV
  that fails the checks above. Until its application can go up the row sends nothing, not even its match (a match
  alone would ask the team to decide on an old job). The platform answers `created` (and approves the match on the day it went in), or
  `duplicate` when the job already has an application; `409` when the job was declined or closed, or the CV does
  not match the one it holds (`cvSha256` is required when the platform has a CV for the job, and refused when it
  has none).
- **Email** (`kind: "email"`, under the `track` lease): an employer email about an application, read in the
  person's job-search mailbox. One row per email in `clients/<client>/emails.csv`: `job_id` (a status.csv row with
  an application), `received_on` (YYYY-MM-DD, from 2020 to today), `category` (`received`, `assessment`,
  `interview`, `offer`, `rejection` or `info`), `sender` and `subject` (each cut to 200 characters), `message_id`
  (the mail's Message-ID or another stable id; it makes the record key, so one email goes up once) and `synced`
  (written by sync only). It waits until the platform has taken the application; the platform answers `created`,
  `duplicate` for a key already used, or `404` when the person has no application for the job. A change of stage,
  such as an interview, still goes up as a status (`apply.py outcome`).
- **Close** (`kind: "close"`, with `reason`: the note `apply.py close` added, up to 200 characters, for the team
  only): sent under the `track` lease, only when the row's status is `closed` and the platform already took its
  match. The platform answers `updated` (closed now) or `duplicate` (already closed), 404 when the person has no match
  for the job, and 409 when the job already has an application (send its outcome as a status instead).
- **Deliverable** (`kind: "deliverable"`, from `clients/<client>/deliverables/<service>.json`, under the `tailor`
  lease): `service` (cv, linkedin, cover-letter or interview), `status` (not_started, in_progress or delivered),
  `score` and `scoreBefore` (whole numbers from 0 to 100), `detail` `{parts: [...]}` with 1 to 20 parts, each
  `{id, label, max, before, after}` (an id of a lowercase letter then up to 39 lowercase letters, digits or `_`; a
  label of up to 60 characters; a max from 1 to 100; before and after from 0 to max, or null), `note` (up to 1000
  characters, no control characters) and `fileUrl` (an https link without a user or password, up to 2048
  characters; an empty string clears it). The record is at most 8000 bytes. The platform answers `updated` with the
  id `<candidateId>:<service>`. A score, detail, note or file link that is left out keeps the saved one. The key is
  `sha256("v2|" + candidateId + "|deliverable|" + service + "|" + content)[:32]`, where content is the SHA-256 of the
  record's JSON without its key (keys sorted, no spaces), so a changed file goes up once, as a new version.
  `sync/deliverables.json` keeps the key the platform took for each service.

## Gate

`apply.py list` and `log` need the link. They take the person's `apply` lease for an hour (`log` renews it; sync or
`python apply.py done <client>` releases it) and refresh `approvals.json` first. A role is READY only when the
team approved it with the CV whose SHA-256 is in status.csv, the client did not stop it, and the approvals are under an
hour old. Without the link nothing is READY.

## Email

GradHarbour sends the weekly emails to clients. Apply Desk sends no email: `weekly.py` only writes files.
