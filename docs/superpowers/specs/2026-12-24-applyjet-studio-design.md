# GradHarbour, ApplyJet and Scrape Studio as one system: the design
24 December 2026. Read from: GradHarbour main `dd9213b`, ApplyJet public `b2d7988` and private `ae46b55`, Scrape Studio private main.
Paths: `server/`, `dist/`, `docs/`, `drizzle/` and `apply-desk/` are GradHarbour's. `aj/` is ApplyJet's public edition, `aj-private/` the private one, `studio/` is Scrape Studio.
Words: **the tool** is ApplyJet with GradHarbour's connector. **A call** is one trip to the database, a batch counts as one. **The check** is the scheduled job that runs every 5 minutes today. "Guess" marks what no file proves.
The two migrations and the queries named here ran in memory on SQLite 3.45.1 on top of all existing migrations. Nothing ran on D1, in a browser or against the live site.

## 1. The goal
1. A job that fits stands in "Ready to decide" with its CV and its scores after the next hourly run. Today that takes two hours to half a day.
2. One screen, **Control**, shows every customer and changes one or many of them at once.
3. Every rule a founder may want different is a value in Operations: one for everybody and, where needed, an own value for one customer. The tool says which version it works with.
4. Every open screen follows a change by itself: after 15 seconds for the team, 30 for a customer, 60 when nobody touches the page.
5. The team still decides every role and every CV. Software never signs in, sends an application, ticks a consent box or writes to an employer.

| Who | Today | After |
|---|---|---|
| Team | 15 tabs, a customer's settings spread over four of their window's tabs, Refresh, one customer at a time, scores as one line of text | Control for all customers; one settings sheet; one CV view with scores; timelines; links from record to record |
| Customer | Reload to see news; interview date, letter and older messages missing | The page updates itself; each application says what happens next, with interview, CV and letter on the page |
| The tool | Six typed commands a round, a rule file for everybody, one report at the end of a run | One command an hour, settings from Operations, progress while it works, orders from the team |

## 2. Decisions
### 2.1 How it is built
| # | Decision | Reason |
|---|---|---|
| 1 | ApplyJet's public edition goes into `applyjet/`. What is ours lies in `applyjet/gradharbour/` and in the connector | It has no personal data, a free licence (MIT), and a script can bring in later versions |
| 2 | Operations is the master of settings, decisions, facts and stops. The tool always starts the talk | The site cannot reach the tool's computer |
| 3 | One table `engine_settings` for a customer's own values, one row `engine` in `crm_settings` for everybody's. One module, `server/engine-settings.mjs`, holds the catalogue of all settings | A setting is added in one place; server, page and tool read the same list |
| 4 | A setting is named by the tool's own path (`resume.limits.ats`, `sources.sites.linkedin.on`, `schedule.min_fit`). Ours start with `gh.` | No translation table |
| 5 | A value that has a home stays there: switch and daily limit in `applydesk_autopilot`, weekly goal in `candidate_search_preferences`, roles, places, languages, pay and exclusions in `application_permissions.profile_json`. The old engine's "daily limit" box (`server/form-details.mjs:112`) is hidden, its value kept | No second place for one thing |
| 6 | A run reports by a small beat that overwrites one row. Open questions sit in that row, an evaluation in the role, CV quality in the CV | No tables for issues, scores or reports, few written rows |
| 7 | Paused means paused: with `started_at` set and `running = 0`, new roles, CVs and find or tailor leases get 409 at once. History, status, email and close still pass. A customer who was never started is treated as today | `agentAllowed` (`server/agents.mjs:120-129`) does not look at the switch today |
| 8 | The server refuses an ATS score under 60, as now. Above that each customer has a lowest score (60 to 85, default 60) and a goal (80 to 95, default 85) | Truthful CVs score 60 to 93, the middle one 78 (`server/agents.mjs:32-36`). A fixed 85 would refuse more than half |
| 9 | One colour rule: goal or more is "Good" (green), lowest to goal is "Below the goal" (amber), less is not accepted. The scorer is always named, two scorers are never averaged (`docs/CRM.md:163`). Scores of the kind `requirements` keep 80 and 65 | Two files hold the limits today and could drift apart |
| 10 | A role that the tool or the list brought is offered for a decision only with its CV; before that it says "CV in preparation". A role a person adds always gets a CV. What the tool's check advises against waits in a folded group "Not advised" with the reasons | One decision for role and CV together, and nothing disappears unseen |
| 11 | The tool drafts a customer's facts, the team confirms them once in Operations. A confirmed text stays in force when a newer draft comes | A cloud run has no lasting folder; no CV may be written from unchecked facts |
| 12 | Open screens ask "what changed since number N" on `staff_activity.id`. No new service, no new column | The number and its index exist (`drizzle/0019_activity_log.sql:18`) |
| 13 | Found jobs reach the lists in a step of the check, with Off, Suggest and Add. No fifth cron | One cron slot is left and stays free |
| 14 | Scrape Studio gets job titles and the place "Ireland". Never a customer, a number of customers or a request made for one person | Settled rule |
| 15 | The panel of the older engine stays, folded, as the last row of Control, with the same ids | `dist/application-operations.js` and the rights of the booking role stay untouched |
| 16 | Stored names never change: tables `applydesk_*`, key `applydesk` in `crm_settings`, state keys `applydesk-*`, event `applydesk.needs_person`, actor `applydesk@system`, the file prefix, old log lines. Four places compare stored text and first learn both spellings: `server/ops-alerts.mjs:120`, `server/automations.mjs:348`, `server/applydesk-autopilot.mjs:1508`, `dist/staff-settings.js:73` | Changing only the label breaks them silently |
| 17 | No new email goes to a customer by itself. "Send all 12" is a press | Settled rule |
| 18 | The team approves one role at a time. Only Decline, with a reason, works for many | Approving is the decision on a CV; it needs a look |
| 19 | An interview is one column on the employer message that announced it, with the keys `job_mail_events.meeting_json` already uses, plus `with` and `state` | No new table; `pilotMeeting`, `customerInterview` and `pilotCalendar` read that shape today |
| 20 | Texts and module names change from Apply Desk to ApplyJet in the last part, by script | A large rename must not hide a change in behaviour |

### 2.2 Akshay's CV rules and ApplyJet's, each as a setting per customer
Numbers are lines in `apply-desk/CV-RULES.md` and `aj/prompts/resume_prompt.md`. The default is the safer of the two.

| Rule | Akshay | ApplyJet | Setting and choices | Default |
|---|---|---|---|---|
| Job titles | The real title never changes, one true bracket is fine (64, 92) | A new title for each advert (21, 61-109) | `gh.titles`: official, official-fit (one true bracket) | official |
| Headline | The real present title (64) | None (249) | `gh.headline`: official, official-fit, none | official |
| Length | One full page up to about 5 years, then two (59-60) | Two pages (139, 282) | `gh.length`: by-experience, 1, 2 | by-experience |
| Order of sections | By field and level, licences near the top (21-39, 61) | Fixed (248) | `gh.order`: by-field, graduate, experienced, regulated | by-field |
| Summary | Up to 40 words (67-70) | 35 to 50 words (205) | `gh.summary`: 40, 50 | 40 |
| Skill groups | 3 (72-73) | 3 to 4 (111-139) | `gh.skills`: 3, 4 | 3 |
| Bullets | 4-6 now, 3-5 before, old jobs one line (76-82) | 3-5 recent, 1-2 old | `gh.bullets`: full, short | full |
| Cover letter | Only when asked for (98-102) | Always possible | `gh.letter`: asked, always, never. Always 220 to 300 words | asked |
| ATS score | 60 or more | 85, aim 90 | `resume.limits.ats`: 60 to 85. `resume.limits.aim`: 80 to 95 | 60 and 85 |
| Own scorecard | 80, or 70-79 with a stated missing detail (104-127) | 85 as a warning | `gh.audit`: 80, 85 | 80 |
| Words of the advert | Only proven ones | 95 % of them | `resume.limits.keywords`: 90, 95, 100 | 95, counted only over words the customer's facts prove |
| Look | A4, one font, no tables (65) | Three templates | `resume.template`: classic, modern, compact | classic |
| File name | Name-CV-Company | Prefix and code | `resume.file_name`: three fixed patterns | `{name}-CV-{company}` |

**Never a setting, checked for every CV:** employers, dates and facts as confirmed; no added seniority; no visa, birth date, nationality or photo; both lists of banned words; clean file details; page two never only education; a number only when the customer gave it; the plain real title in application forms; the sent file stays locked. ApplyJet's "fitted" titles are not offered: an employer can check a title (question 1).

## 3. Data model
Both files only add. Put `--> statement-breakpoint` between the statements, as the older files have it. Journal entries: `drizzle/meta/_journal.json` idx 45 and 46, `when` above 1800028800000. Every new column on an old table may be empty, so the Worker that is live now keeps working: first the migration, then the deploy.

### 3.1 `drizzle/0048_engine_link.sql`
```sql
-- A customer's own values, only what differs from the values for everybody.
CREATE TABLE engine_settings (
  candidate_id TEXT PRIMARY KEY NOT NULL REFERENCES candidates(id) ON DELETE CASCADE, -- whose values
  settings_json TEXT NOT NULL DEFAULT '{}' CHECK (length(settings_json) <= 8000 AND json_valid(settings_json)), -- flat, for example {"schedule.min_fit":80}
  version INTEGER NOT NULL DEFAULT 1, -- plus one at each change, a save names the version it saw
  updated_by TEXT NOT NULL, updated_at TEXT NOT NULL -- email of the team member, and when (UTC)
);
-- What the team asks the tool to do for one customer.
CREATE TABLE engine_orders (
  id INTEGER PRIMARY KEY NOT NULL, -- number of the order
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE, -- for whom
  kind TEXT NOT NULL CHECK (length(kind) BETWEEN 2 AND 30), -- run, find, cv, letter or open-check, the list is in engine-link.mjs
  match_id TEXT NOT NULL DEFAULT '', -- the role, empty for an order that has none (empty and not NULL, so the unique index works)
  note TEXT CHECK (note IS NULL OR length(note) <= 500), -- what the team wants changed, for the writer
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting','taken','done','failed','cancelled','expired')), -- where it stands
  message TEXT CHECK (message IS NULL OR length(message) <= 300), -- the tool's answer or the reason it failed
  run_id TEXT, -- the run that did it
  asked_by TEXT NOT NULL, asked_at TEXT NOT NULL, -- email of the team member, and when
  expires_at TEXT NOT NULL, -- 24 hours later, after that nobody takes it
  taken_by TEXT, taken_at TEXT, -- name of the key that took it, and when
  lease_until TEXT, -- 15 minutes, each beat makes it longer, a lapsed one goes back to waiting
  tries INTEGER NOT NULL DEFAULT 0, -- how often it was taken, after 3 it fails
  done_at TEXT -- when it ended
);
CREATE UNIQUE INDEX engine_orders_open ON engine_orders (candidate_id, kind, match_id) WHERE state IN ('waiting','taken');
CREATE INDEX engine_orders_state ON engine_orders (state, id);
-- One row for each run, overwritten while it works.
CREATE TABLE engine_runs (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) BETWEEN 8 AND 64), -- made by the tool, the same on every repeat
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE, -- for whom
  agent TEXT NOT NULL, -- name of the key
  order_id INTEGER, -- the order that started it, empty for a run by the clock
  state TEXT NOT NULL DEFAULT 'working' CHECK (state IN ('working','done','failed','stopped')), -- where it stands
  step TEXT NOT NULL DEFAULT '' CHECK (length(step) <= 40), -- find, shortlist, open-check, read, evaluate, write, build, check, letter or push
  done INTEGER NOT NULL DEFAULT 0, total INTEGER, -- how many of this step are finished, and of how many (empty when nobody knows yet)
  note TEXT CHECK (note IS NULL OR length(note) <= 200), -- the role in hand, for the team
  steps_json TEXT NOT NULL DEFAULT '[]' CHECK (length(steps_json) <= 8000 AND json_valid(steps_json)), -- finished steps with start, seconds and count
  waits_json TEXT NOT NULL DEFAULT '[]' CHECK (length(waits_json) <= 6000 AND json_valid(waits_json)), -- what waits for a person
  settings_rev TEXT CHECK (settings_rev IS NULL OR length(settings_rev) <= 64), -- the version of the settings it works with
  started_at TEXT NOT NULL, -- when it began
  beat_at TEXT NOT NULL, -- last sign of life
  finished_at TEXT -- when it ended
);
CREATE UNIQUE INDEX engine_runs_working ON engine_runs (candidate_id) WHERE state = 'working';
CREATE INDEX engine_runs_customer ON engine_runs (candidate_id, started_at);
CREATE INDEX engine_runs_started ON engine_runs (started_at);
-- The facts a CV may use. The tool drafts them, a person confirms them.
CREATE TABLE customer_facts (
  candidate_id TEXT PRIMARY KEY NOT NULL REFERENCES candidates(id) ON DELETE CASCADE, -- whose facts
  draft_text TEXT CHECK (draft_text IS NULL OR length(draft_text) <= 60000), -- newest draft
  draft_cv_id TEXT, draft_at TEXT, -- the customer's own CV it was made from, and when
  confirmed_text TEXT CHECK (confirmed_text IS NULL OR length(confirmed_text) <= 60000), -- the only text a CV may use
  confirmed_cv_id TEXT, -- the own CV it was compared with
  confirmed_by TEXT, confirmed_at TEXT, -- email of the team member, and when
  version INTEGER NOT NULL DEFAULT 1, -- plus one at each change
  updated_at TEXT NOT NULL -- when
);
ALTER TABLE applydesk_runs ADD COLUMN run_id TEXT; -- the run in engine_runs, empty for older reports
CREATE UNIQUE INDEX applydesk_runs_run ON applydesk_runs (run_id) WHERE run_id IS NOT NULL;
ALTER TABLE matches ADD COLUMN run_id TEXT; -- the run that found the role
CREATE INDEX matches_run ON matches (run_id) WHERE run_id IS NOT NULL;
ALTER TABLE matches ADD COLUMN eval_json TEXT CHECK (eval_json IS NULL OR (length(eval_json) <= 4000 AND json_valid(eval_json))); -- why the role fits or not, for the team
ALTER TABLE application_cv_versions ADD COLUMN run_id TEXT; -- the run that wrote the CV
CREATE INDEX application_cv_run ON application_cv_versions (run_id) WHERE run_id IS NOT NULL;
ALTER TABLE agent_keys ADD COLUMN app_version TEXT; -- version of the tool, from its last beat
ALTER TABLE agent_keys ADD COLUMN next_run_at TEXT; -- when it will start by itself
ALTER TABLE staff_tasks ADD COLUMN candidate_id TEXT; -- the customer the task is about
ALTER TABLE staff_tasks ADD COLUMN match_id TEXT; -- the role the task is about
CREATE INDEX staff_tasks_candidate ON staff_tasks (candidate_id) WHERE candidate_id IS NOT NULL;
ALTER TABLE support_messages ADD COLUMN match_id TEXT; -- the role the customer asks about
ALTER TABLE application_updates ADD COLUMN meeting_json TEXT CHECK (meeting_json IS NULL OR (length(meeting_json) <= 2000 AND json_valid(meeting_json))); -- the interview: start, end, timeZone, format, location, link, deadline as today, and with (whom), state (confirmed, moved or cancelled)
CREATE INDEX applydesk_queue_customer ON applydesk_queue (candidate_id, state); -- Control: counts for each customer
CREATE INDEX agent_records_day ON agent_records (kind, created_at, candidate_id); -- roster: CVs made today
CREATE INDEX matches_decided ON matches (decided_at) WHERE decision = 'approved'; -- the check: these five replace whole-table reads
CREATE INDEX application_cv_created ON application_cv_versions (created_at);
CREATE INDEX application_updates_created ON application_updates (created_at);
CREATE INDEX support_messages_created ON support_messages (created_at);
CREATE INDEX applications_created ON applications (created_at);
```

### 3.2 `drizzle/0049_jobs_to_lists.sql`
```sql
-- Which found job was offered to which customer, and what became of it.
CREATE TABLE job_fits (
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE, -- for whom
  job_id INTEGER NOT NULL REFERENCES job_finds(id) ON DELETE CASCADE, -- the advert
  score INTEGER NOT NULL CHECK (score BETWEEN 0 AND 100), -- section 8.2
  why_json TEXT NOT NULL DEFAULT '[]' CHECK (length(why_json) <= 1000 AND json_valid(why_json)), -- short reasons, for the team only
  state TEXT NOT NULL DEFAULT 'suggested' CHECK (state IN ('suggested','added','skipped','undone')), -- what became of it
  match_id TEXT, -- the role made from it
  batch_id TEXT, -- one filling, so that it can be undone as a whole
  changed_by TEXT NOT NULL, -- email of the team member, or system
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, -- when it was offered, and the last change
  PRIMARY KEY (candidate_id, job_id)
) WITHOUT ROWID;
ALTER TABLE scrape_requests ADD COLUMN ask_json TEXT CHECK (ask_json IS NULL OR (length(ask_json) <= 4000 AND json_valid(ask_json))); -- the full question, section 4.6
ALTER TABLE scrape_requests ADD COLUMN repeat TEXT CHECK (repeat IS NULL OR repeat IN ('morning','twice')); -- weekdays 06:30, or 06:30 and 13:00
ALTER TABLE scrape_requests ADD COLUMN next_at TEXT; -- when a repeating request is due again
ALTER TABLE scrape_requests ADD COLUMN progress_done INTEGER; -- sources read
ALTER TABLE scrape_requests ADD COLUMN progress_total INTEGER; -- of how many
ALTER TABLE scrape_requests ADD COLUMN progress_at TEXT; -- when that was said
ALTER TABLE job_finds ADD COLUMN level TEXT; -- intern, graduate, junior, mid, senior, lead or head
ALTER TABLE job_finds ADD COLUMN needs_language TEXT; -- a language the job asks for
ALTER TABLE job_finds ADD COLUMN written_in TEXT; -- language of the advert
ALTER TABLE job_finds ADD COLUMN visa TEXT CHECK (visa IS NULL OR visa IN ('offers','refuses')); -- what the advert says about sponsorship, empty when it says nothing
CREATE INDEX job_fits_list ON job_fits (candidate_id, state, score);
CREATE INDEX job_fits_job ON job_fits (job_id);
CREATE INDEX job_fits_batch ON job_fits (batch_id) WHERE batch_id IS NOT NULL;
```

### 3.3 What must follow the tables
| Place | Change |
|---|---|
| Deletion, `server/application-admin.mjs:255-276` (founder's OK) | Add `engine_settings`, `engine_orders`, `engine_runs`, `customer_facts`, `job_fits` to the loop, `applydesk-start-mail:` and `jobs-fill:` to the state keys, and set `candidate_id` and `match_id` of `staff_tasks` to NULL |
| Export, `server/application-admin.mjs:33-75` | Add the facts and the own settings without the writer's note. Suggestions, fit and evaluation stay out, as the fit does today |
| Keeping, `server/retention.mjs:9-65` | Ended orders and runs go with `opsDays` (90 days). No new period, so the privacy pages stay as they are. The report of a run stays in `applydesk_runs` |
| Requests that repeat | Never removed by the 90-day rule |
| Backup, `server/backup.mjs:22` | `job_fits` joins `job_finds` in the list that is left out: its job numbers mean nothing without that table |
| Documents and checks | `docs/DATA-MODEL.md`, `docs/AGENT-LINK.md` (still says 85, the server takes 60), `server/check-customer-isolation.mjs` |

## 4. The contract between Operations and the tools
### 4.1 Settings
- Stored flat: `{"schedule.min_fit": 80, "gh.length": "1", "sources.sites.linkedin.on": false}`. A list is replaced as a whole. A value of null takes the own value away.
- For everybody: `crm_settings`, key `engine`: `{"customer": {the same flat keys}, "team": {"autoStart": false, "autoClose": false, "studioOpen": true, "remindHours": 4, "sameJob": 2}}`. It has its own route, as the key `applydesk` has (`server/applydesk-autopilot.mjs:274-308`), and does not join `CRM_SETTING_KEYS` (`server/crm.mjs:31`). Its version is `updated_at`.
- What counts for a customer: the catalogue's default, then everybody's value, then the own value. The server merges; the tool gets one finished list and never knows where a value came from.
- `engine-settings.mjs` refuses an unknown key, a value outside the choices, a goal below the lowest score, and any score under 60.
- `settingsRev` is a text of at most 64 characters that the tool only compares: revision of the permission, version of the switch, version of `engine_settings`, weekly goal, first 8 characters of the own CV's id, number and last day of the live services, version of the facts, version of everybody's values. All of them exist, so nothing extra is written.
- `jobsRev` is the newest of `applydesk_queue.updated_at`, `matches.decided_at`, `applications.updated_at` and `application_updates.created_at` of that customer.

`GET /api/agent/roster` gains `settingsRev` and `jobsRev` for each person, and `logId` and `sameJob` for the whole answer. `GET /api/agent/people/:id` keeps every field it has and gains (`since=<jobsRev>` sends only roles and applications that changed after it):

```json
{ "settingsRev": "p12.a4.e3.g25.c1f2e3d4a.s2-20270131.f2.d8", "jobsRev": "2026-12-24T13:05:11.000Z", "logId": 48217,
  "settings": { "schedule.min_fit": 70, "schedule.slots": [{ "start": "08:00", "end": "22:00" }], "schedule.max_per_run": 3,
    "resume.limits.ats": 60, "resume.limits.aim": 85, "gh.titles": "official", "gh.length": "by-experience", "sources.sites.linkedin.on": true },
  "facts": { "state": "confirmed", "version": 2, "text": "Full text of the confirmed facts" },
  "matches": [{ "id": "m_9", "queue": "ready-to-apply", "addedBy": "team" }] }
```

`addedBy` is `tool` when `agent_records` knows the role, `list` when `job_fits.changed_by` is `system`, else `team`. The connector writes each value where the tool reads it: `schedule.*` through `save_schedule` (`aj-private/tools/gradharbour.py:358`), `resume.*` and `sources.*` through `config.put` (`aj/tools/config.py:770`), `gh.*` under `engine` in its own document `settings/gradharbour` (`:676`), and `resume.limits.pages` from `gh.length`. A local copy is never the master; an unchanged `settingsRev` writes nothing.

### 4.2 Progress: `POST /api/agent/beat`
The connector sends it by itself, from one helper `progress.py` that `applyjet.py` and `batch.py` call after a command that changed something, at most once in 60 seconds. No agent has to think of it and it costs no model time. A beat that fails never stops the work.

```json
{ "schema": "gradharbour.applyjet.beat.v1", "app": "2026.12.24+b2d7988", "nextRunAt": "2026-12-24T15:00:00Z", "since": 48210,
  "runs": [{ "runId": "r-2026122414-7f3a91", "candidateId": "c_1", "email": "a.example@example.com", "orderId": 17,
    "settingsRev": "p12.a4.e3.g25.c1f2e3d4a.s2-20270131.f2.d8", "startedAt": "2026-12-24T14:00:12Z",
    "step": "write", "done": 3, "total": 6, "note": "Example Bank, data analyst",
    "steps": [{ "step": "find", "at": "2026-12-24T14:00:12Z", "seconds": 210, "count": 14 }],
    "waits": [{ "kind": "fact", "matchId": "", "text": "Two job dates are missing" }] }],
  "orders": [{ "id": 16, "state": "done", "message": "CV version 3 is there" }] }
```

```json
{ "at": "2026-12-24T14:10:02Z", "everySeconds": 60, "since": 48217, "changed": ["c_2"],
  "stop": [{ "candidateId": "c_3", "why": "paused" }],
  "orders": [{ "id": 18, "candidateId": "c_2", "kind": "cv", "matchId": "m_9", "note": "Put the reporting work first", "leaseUntil": "2026-12-24T14:25:02Z" }],
  "runsLeftToday": 141 }
```

- `everySeconds`: 60 while a run works, 120 when idle. `changed`: customers with log lines newer than `since` that this key did not write; `null` means "read all again" (more than 200 lines, or `since` unknown). `stop`: paused, ended or being deleted.
- The first beat of a run inserts its row. A working run of the same key, or of any key silent for 20 minutes, is closed as `stopped`. Any other working run wins, and the newcomer reads its own customer in `stop`.
- At most 6 calls. It writes no line in the activity log. About 2,500 written rows a day at 40 customers and 60 beats each.

The end: `POST /api/agent/runs` as today plus `runId`, `orderId` and `settingsRev`. It closes the row in `engine_runs` and writes `applydesk_runs` once (`run_id` is unique). It must also start to check the email, as every other route does (today `server/agents.mjs:702-773` checks only the id).

### 4.3 Orders
| Kind | Role | Meaning |
|---|---|---|
| `run` | no | A full run now |
| `find` | no | Look for jobs only |
| `cv` | yes | Write the CV, or write it again with the note |
| `letter` | yes | Write the letter, or write it again |
| `open-check` | no | Look again whether the adverts of the open roles are still there |

- The team asks with `POST /api/staff/engine/orders`: `{"customers": ["c_1", "c_2"], "kind": "run"}` or `{"customers": ["c_1"], "kind": "cv", "matchId": "m_9", "note": "Put the reporting work first"}`. The answer: `{"asked": [{"id": 17, "customer": "c_1"}], "refused": [{"customer": "c_2", "why": "Paused"}]}`.
- One open order for each customer, kind and role. A second press answers "Already asked at 14:02".
- Orders travel only in the answer to a beat. The lease lasts 15 minutes and each beat renews it. After 3 tries an order fails with a reason, after 24 hours it expires; the POST and the beat first tidy such rows, so no scheduled step is needed.
- No order can apply, sign in, send an email or approve. The five kinds are a list in code on both sides.
- `cv` for a role that is approved and not yet sent asks first, then takes the approval back in the same batch. For a sent role it is refused. A CV made for an order does not count against the daily limit.

### 4.4 Evaluation and CV quality
`POST /api/agent/evals`, up to 20 roles, one statement; roles of another customer or already decided come back as ignored with the reason:

```json
{ "candidateId": "c_1", "email": "a.example@example.com", "runId": "r-2026122414-7f3a91",
  "evals": [{ "matchId": "m_9", "score": 84, "verdict": "Apply", "flags": ["Level not stated"], "confidence": "high", "real": "Open on the employer's own board",
    "gaps": ["Power BI"], "lead": ["Monthly reporting in SQL"], "rows": [{ "need": "SQL", "weight": 3, "fit": "strong", "proof": "Reporting job, 2023 to 2026" }] }] }
```

`score`, `verdict` and `flags` go to `matches.fit_json`, the rest to `eval_json` (5 gaps, 3 lead points, 12 rows at most). The tool passes a role when its score reaches `schedule.min_fit`; ApplyJet's 0 to 5 is this number divided by 20.

The header `X-ATS-Report` stays base64url JSON of at most 8,000 characters. The fields of today stay and these are added, all optional, so the old toolkit keeps working:

```json
{ "overall": 88, "technical": { "pct": 90, "got": 18, "total": 20 }, "title": { "detected": "Data Analyst", "inCv": true }, "pages": 1, "humanize": 0, "missing": ["power bi"],
  "scorer": "ATS Hound 2026.12", "rules": "p12.a4.e3.g25.c1f2e3d4a.s2-20270131.f2.d8", "goal": 85, "keywords": { "found": 38, "total": 40 },
  "matched": ["sql", "python"], "checks": [{ "name": "pages", "ok": true, "note": "1 of 1" }] }
```

`matched`: 40 words of up to 40 characters. `checks`: 20 of a name (24), true or false, and a note (80): ApplyJet's gates and our own (facts, unproven words, degree, reading back, order of sections, page two). Stored text stays within 4,000 characters: both sides shorten in the same order, notes of passed checks first, then matched words from the end. New header `X-Run-Id` for a CV. Push records take an optional `runId`; an email record takes `meeting` with the keys of `meeting_json`.

### 4.5 Facts
`POST /api/agent/people/:id/facts` with `{"text": "...", "cvId": "..."}` stores a draft; the tool sends it when a new own CV or a changed form appears. The team sees draft and confirmed text side by side in Details. Confirm is refused (422) while a line still says "to be confirmed". Only the confirmed text leaves the server, and without it the tool writes no CV.

### 4.6 Scrape Studio: jobs, adverts seen open, requests
- A job record gains `level`, `needs_language`, `written_in` and `visa`. All jobs are sent once more, because their signature changes (`studio/studio/connect/__init__.py:370`).
- New event `seen` on `POST /api/agent/jobs`: `{"event": "seen", "links": ["https://jobs.example.com/1234"]}`, up to 500 links that the last run saw open. It is needed because a job that was only looked at again is not sent (`checked_at` stays out of the signature, `__init__.py:399`). The server compares the links with adverts and then with roles in work, stores only `applydesk-open:<role>` with "Scrape Studio" as who, and answers only "received". So Studio never learns which advert belongs to a role.
- A request keeps `value` and `place` as short readable text and gains `ask_json`. Allowed keys, checked on both sides: titles, places, similar, levels, ways, unsaid, days, skills, need_skill, skip, languages, employers, look, fresh, most (`studio/studio/scrapes.py:40-56`). `most` is always set, 200 by default. `look` is `["sources", "companies"]` by default; job sites only when a person ticks them.
- Progress: Studio answers `taken` again with `done`, `total` and `message` whenever they changed. 409 means the request was cancelled there, so the run stops.
- Repeat: `morning` is weekdays 06:30, `twice` is 06:30 and 13:00, Irish time. With the answer "done" the server writes `next_at`. Studio's own poll first sets due requests, and once those taken over 24 hours ago without progress, back to waiting. A computer that was off catches up at its next poll.
- Contacts keep their routes (`server/applydesk-contacts.mjs`). They come from Studio's Contact Finder or the Ops Console, never from the tool, and messages stay drafts that a person sends.

### 4.7 When things go wrong
| Case | What happens |
|---|---|
| The tool is offline | Orders wait 24 hours. Control says "Last seen 09:40". The warning about missing runs looks at the last beat, not at the last finished run. Customer pages are not affected |
| Network lost during a run | The connector keeps an outbox and sends it with the same record keys |
| The same thing arrives twice | Roles, CVs and applications: known key, same answer, nothing new. Evaluations and beats: overwritten in place. Orders: the open one is returned. Jobs: nothing changes, no log line |
| Too late | Role already decided, or customer paused, ended or being deleted: 409 with the reason, noted by the tool as "ignored", never sent again. The end of a run that was already stopped is still accepted |
| 503 because a call was full | The connector sends 6 records a call and sends the rest again at once |
| Team and tool differ | Decision, service, settings and stop: the server wins. A newer draft CV: the tool wins until the approval, after that the approved file stays. A status that differs: nothing is overwritten, it appears as a wait and a person settles it |
| Two computers | Leases for each customer and step, as today, and one working run for each customer |
| Two people change one setting | The second gets 409: "Changed by <name> at 14:02", with the new value shown |

### 4.8 Older names stay valid
Push schema `gradharbour.applydesk.push.v2` is accepted beside `gradharbour.applyjet.push.v3`, and the answer repeats the one that was sent. `/api/staff/applydesk/settings` stays beside `/api/staff/applyjet/settings`. The old user agent, the old headers and `/api/me/applydesk/stop` go on working. A tool that sends no beat is shown as today, by its finished runs.

### 4.9 Routes
| Route | Who | Calls |
|---|---|---|
| POST `/api/agent/beat`, `/api/agent/evals`, `/api/agent/people/:id/facts` | Key with scope `all`; a scraper key gets 403 (`server/agents.mjs:905`) | 6, 4, 4 |
| GET `/api/staff/engine?customer=` | owners, admins | 6 |
| GET `/api/staff/engine/runs?customer=&state=&before=`, `/api/staff/engine/runs/:id` | owners, admins | 3 |
| GET, PUT `/api/staff/engine/defaults` | read: owners, admins; change: owners | 4 |
| GET, PUT `/api/staff/candidates/:id/engine`; GET, PUT `/api/staff/candidates/:id/facts` | owners, admins | 5, 4 |
| POST `/api/staff/engine/bulk`; POST `/api/staff/engine/orders`, DELETE `/:id` | owners, admins | 8, 5 |
| GET `/api/staff/cvs/:id`; GET `/api/staff/roles/:matchId/timeline`; GET `/api/staff/candidates/:id/timeline` (extended) | owners, admins | 3 |
| GET `/api/staff/job-fits?customer=`; POST `/api/staff/job-fits` (add, skip, undo) | owners, admins | 3, 8 |
| GET `/api/staff/changes?since=` | every team role; lines of areas that a role may not open are left out | 3 |
| GET `/api/changes` | the customer, own number only | 3 |

Each one goes into `staffNeed` (`server/staff.mjs:28-88`) and every GET into `READS` of `server/check-free-plan-limits.mjs:87`; `/api/changes` also into `VIEW_READS` (`server/customer-view.mjs:10-13`).

## 5. The folder `applyjet/`
| Part | Exactly |
|---|---|
| From the public edition, `tools/` | applyjet, tracker, config, ws, clients, batch, guard, world, run_schedule, profile, db, db_sync, agent_log, netcall, insights, export_crm, find_jobs, ats_boards, linkedin_scan (public lists only), remote_feeds, companies, firecrawl, open_check, jd_fetch, keyword_score, humanize_check, pick_projects, ats_hound, ats_hound_test, resume_audit, pagecount, page_fill, md2docx_v7, letter2docx, docmeta, docstyle, selfcheck, check_agents, check_links |
| Also from it | `config/{applyjet,schema,places}.json`, `data/ats_hound_dict.json`, `data/schema/`, `db/{schema,openapi}.json`, `prompts/`, `.claude/agents/`, `.claude/skills/`, `profile.template/`, `profile.example/`, `clients/README.md`, `clients/demo-nora/`, `tests/`, `LICENSE`, `THIRD_PARTY.md`, `requirements.txt`, `setup.sh` |
| From the private edition, now ours | `tools/gradharbour.py`, `docs/gradharbour.md`, `tests/test_gradharbour.py`, `tests/gradharbour/{server.mjs,standin.py}` and the marked GradHarbour parts of `clients.py` and `db.py`. They hold made-up people only |
| Ours, new: `applyjet/gradharbour/` | `run.py`, `progress.py`, `truth.py`, `linkedin_profile.py`, `sources_ie.py`, `ai_tells.txt`, `rules/{CV-RULES,PLAYBOOK,COMPANY,RUN}.md`, `upstream/{allow.txt,changes.txt,UPSTREAM.json}` |
| Carried over from `apply-desk/` | Into `truth.py`: fact guard, unproven and missing words, degree, reading the file back, five extra wording checks, all as gates that block. Into `linkedin_profile.py`: the profile check in 12 parts. Into `sources_ie.py`: Workday, Workable, Personio and the employer list. The penalty for declined kinds moves to section 8. Tests: test_human_cv, test_cv_truth_and_score, test_final_fix, test_engine_fixes, test_linkedin_drafts, test_sources_forms, test_answers, and from test_autopilot the lease, route, safe-fetch, language and clean-up tests |
| Left out | apply_form.py (presses Submit, ticks consent), gmail_scan.py, api.py, connect.py, crm_presets.json, ai.py, dash_queue.py, migrate_tracker.py, md2docx.py, `web/`, `.github/`, GEMINI.md, Copilot files; from `apply-desk/`: weekly.py, new_client.py, test_dossier_pilot |

**Imports to repair** through the changes list: `tools/applyjet.py:175, 263, 936, 950`, `tools/run_schedule.py:141`, `tools/export_crm.py:290`, `tests/run_tests.py:39-40, 479, 482, 534, 1161`, `tests/test_clients.py:529`. Drop test_api, test_ai and test_connect.

**`run.py`** has three commands. `start`: beat, roster, pull what changed, look for jobs once for everybody without a model (Jobs found first, then public boards, kept 2 to 3 hours without customer data), then the plan. With nothing to do it ends without cost and without a find lease. `finish`: push, report, clean up. `watch`: only on a computer that stays on; it asks the beat and starts the configured command for an order.

**Connector repairs** (`tools/gradharbour.py`): 6 records a call and 503 sent again; lowest score from the settings (line 65 has 85 fixed); kinds `deliverable` and self-applied; all 7 reasons for leaving a job out (`server/agents.mjs:700`); links seen open; audit, pages and wording count in the report; settings, facts and beat of section 4; a customer is active once the facts are confirmed; leases of 3,600 s given back at the end; the customer's folder deleted after a cloud run; "themselves" in place of "himself" (line 122). Fixed: mode `prepare`; apply-assistant, inbox-monitor and outreach-drafter off; no model starts for a paused customer.

**`scripts/update-applyjet.py <clean checkout> [--check]`:** (1) reads the commit, refuses a dirty checkout; (2) copies only files in `allow.txt` and stops at a new file that no list names; (3) compares ours with the checksums in `UPSTREAM.json` and stops at a change made by hand; (4) applies `changes.txt`, old passage to new passage, and stops when an old one is gone; (5) lays our own files on top; (6) looks for real mail domains, phone numbers, keys, user paths and a word list kept outside the repository; (7) undefined names, compile, tests; (8) writes `UPSTREAM.json`; (9) lists changed settings, which the catalogue must learn. `--check` does all this in a temporary folder. It never commits.

**Privacy guard.** `server/check-apply-desk-data.mjs:10-11` learns `^(?:apply-desk|applyjet)/clients/` and the personal places `applyjet/profile/`, `applyjet/data/`, `applyjet/resumes/`; only `demo-*` clients pass; the demo's .docx files go. `.gitignore` gets the same paths, the old lines stay. Customer folders live outside the repository (`APPLYJET_CLIENTS`, `APPLYJET_DB`).

**CI:** a workflow of its own, `.github/workflows/applyjet.yml`, limit 15 minutes, actions pinned as in `checks.yml`: Python 3.12, Node from `.nvmrc`, `node server/build.mjs`, ApplyJet's tests, connector tests with `GRADHARBOUR_CODE` set to the repository (the job fails when the stand-in was used), the carried-over tests, check_agents, check_links, and one test that the tool accepts every key and value of the catalogue: `resume.*` and `sources.*` by `applyjet/config/schema.json`, `schedule.*` by `applyjet/db/schema.json` (document `settings/schedule`); every other key starts with `gh.`.

**When `apply-desk/` goes** (part 9), these read it today: `server/check-free-plan-limits.mjs:417`, `check-no-customer-approval.mjs:270`, `check-team-decides-wording.mjs:15`, `check-facts.mjs:91`, `check-apply-desk-data.mjs:36-57`, the job `apply-desk` in `checks.yml:117-133`, `AGENTS.md`, `CLAUDE.md` and the prompt of the cloud routine, which a founder changes; until then a short `apply-desk/AUTOPILOT.md` points to `applyjet/gradharbour/rules/RUN.md`.

## 6. The master dashboard: Control
Control takes the place of the tab Engine (`dist/staff.html:77`). Address `#control`, with `#engine` still leading there. It shows, changes and links; it is the only place for the tool's settings. Roles are still decided in Apply queue, jobs in Jobs found, a customer's own answers in the tab Details of their window. The booking role opens this tab as today and sees only the row "Older engine"; everything else needs `ops`.

### 6.1 The screens
```
Control                                                        [ Customers | Runs | Defaults ]
18 running · 2 paused · 3 ready to start · 41 to decide · 4 need a person · 1 failed · 2 facts to check
ApplyJet 2026.12.24 · last seen 14:02 · next run 15:00                              [ Run now ]
[ All states v ]  [ Search ]
[ ] Customer     State       Now               To decide  Week    A day  Fit    Jobs found    CVs
[x] A. Example   Running v   Writes CV 3 of 6      5      12/25   12 v   70 v   Suggest v +9   84    ...
[ ] B. Example   Ready v     -                     0       0/25   12 v   70 v   Suggest v      -     ...
    Facts to check                                                                    (problem, opens the place)
[ ] C. Example   Blocked v   -                     2       3/25    8 v   80 v   Add v          79    ...
    Service ended 20 Dec
Show all 24
> Older engine                                                                                    Off
  ( 12 selected   Start   Pause   Run now   Change v   Copy from v   Use shared values   x )  glass, floats

Sheet "A. Example"    [ Search | Rhythm | CV | Letter | More ]                                      x
Running               [ on ]           In use by the tool since 14:10
Lowest fit            [ 80 v ]         Own value · Use the shared value (70)
Jobs found            [ Off | Suggest | Add ]   Same for everybody
Last change 23 Dec 17:20 by an owner · History

Runs   [ All customers v ]  [ All results v ]
14:00  A. Example   Working   Writes CV 3 of 6      found 14 · CVs 2 · waits 1
13:00  B. Example   Done      9 min                 found 22 · CVs 3 · average 86
12:00  C. Example   Failed    "The PDF was not made"                                    [ Run again ]
  Sheet of a run: Find 3:30 (14) · Open check 0:40 (12) · Evaluate 2:10 (6 fit) · Write 5:50 (3) · Send 0:20
  Roles and CVs made (links) · left out 8: fit 5, closed 2, language 1 · what waits for a person
```

On a phone each customer is a card: name and state, Now, three numbers, "Settings". The bulk bar sits above the tab bar. Numbers of the strip are buttons that filter the grid or open the place where the work is done.

### 6.2 Every control
Owners and admins (`ops`) change a customer; owners (`settings`) change "Defaults". "Everybody" values live in `crm_settings`, key `engine`; own values in `engine_settings`; other homes are named. A row marked CV is one of the settings of section 2.2.

| Where | Control | Kind and choices | Default | Stored in |
|---|---|---|---|---|
| Grid, sheet | Running | Menu Start, Pause | Off until started | `applydesk_autopilot.running` |
| Grid | Run now; for one role "Improve CV" (section 7) | Button | | `engine_orders` |
| Search | Lowest fit | Dropdown 60, 70, 80, 90 | 70 | `schedule.min_fit` |
| Search | Jobs found | Off, Suggest, Add | Suggest | `gh.jobs` |
| Search | Most added a day | Dropdown: as "CVs a day", 5, 10, 15, 20 | As "CVs a day" | `gh.jobs_most` |
| Search | Where to look | Ticks: Jobs found, Greenhouse, Ashby, Lever, Himalayas, Jobicy, We Work Remotely, LinkedIn and Indeed (public lists) on; Workday, IrishJobs, Jobs.ie off | As shipped | `sources.sites.<site>.on` |
| Search | Roles, places, languages, pay, employers to leave out | Line with a link to Details | | `profile_json` |
| Rhythm | CVs a day | Dropdown 5, 8, 10, 12, 15, 20 | 12 | `applydesk_autopilot.daily_cap` |
| Rhythm | Goal a week | Dropdown 25, 50, 75, 100, other (1 to 250) | None | `candidate_search_preferences.weekly_goal` |
| Rhythm | Days; hours from and to, Irish time | Ticks; two dropdowns | All; 08:00 to 22:00 | `schedule.days`, `schedule.slots` |
| Rhythm | CVs in one run | Dropdown 1, 2, 3, 5, 8, 10 | 3 | `schedule.max_per_run` |
| CV | The settings of 2.2; lowest ATS score 60 to 85 and goal 80 to 95 in steps of 5 | Dropdowns, two or three short choices as buttons | See 2.2 | `gh.*`, `resume.*` |
| Letter | Cover letter; follow up after 5, 7, 10, 14 days or never (the server fills the date when an application is saved without one, `server/staff.mjs:308`) | Buttons; dropdown | Asked; 7 | `gh.letter`, `gh.follow_days` |
| Letter | Notes for the writer | Text, 600 characters | Empty | `gh.note` |
| More, folded | Font, spacing, name left or centre, headings in capitals, line under headings, sections on or off, contact line, file name, paper A4 or Letter | Dropdowns, switches | As shipped | `resume.*` |
| Defaults | Start ready customers by themselves | Switch | Off | `team.autoStart` |
| Defaults | Close a role nobody decided when its advert is closed | Switch | Off, recommended on | `team.autoClose` |
| Defaults | Scrape Studio's look counts as "advert open" | Switch | On | `team.studioOpen` |
| Defaults | Remind the team after 2, 3, 4, 8 or 24 hours | Dropdown | 4 | `team.remindHours` |
| Defaults | Same job for 1, 2, 3 or 5 customers at most | Dropdown | 2 | `team.sameJob` |
| Defaults | Owner of the queue, customers at once (1 to 8); runs a day (0 to 500) | Dropdowns; number | None, 4; 50 | `crm_settings` `applydesk` and `spend`, moved here from Settings |

Left out of the sheet on purpose: point sizes, margins and colours. They have the shipped values.

### 6.3 One change for many customers
- Tick rows, choose, read the sentence, confirm: "Start for 12 customers. 3 cannot start: CV missing (2), service ended (1)." The sentence is the answer of the same route with `"preview": true`.
- `POST /api/staff/engine/bulk`: `{"preview": false, "customers": [{"id": "c_1", "version": "4.3"}], "change": {"settings": {"schedule.min_fit": 80}}}`. `version` is the version of the switch, a dot, and that of the settings. `change` is one of `running`, `dailyCap`, `goal`, `settings`, `clear` (keys or "all") and `copyFrom` (a customer; only values of `engine_settings`).
- Up to 100 customers. Written as sets in one batch: the ids travel as one JSON value read with `json_each`, never in a loop (one start through `autopilotSave` reads about 20 statements, `server/applydesk-autopilot.mjs:173-215`). `autopilotStatesFor` (`:129`) says who can start.
- The answer: `{"changed": 12, "refused": [{"id": "c_9", "why": "Changed by an owner at 14:01"}]}`. One log line for each customer. Emails of a start wait as `applydesk-start-mail:<id>` for the check, as those of a pause do.

### 6.4 Two open screens stay in step
- `dist/live.js` asks `GET /api/staff/changes?since=48210`; the answer: `{"id": 48217, "all": false, "changes": [{"area": "queue", "customer": "c_1", "subject": "m_9"}], "runs": [{"customer": "c_1", "id": "r-2026122414-7f3a91", "step": "write", "done": 3, "total": 6, "at": "2026-12-24T14:10:02Z"}]}`. At most 50 lines, then `"all": true` and the screen reads itself again. `runs` moves the column "Now" without another question.
- The area comes from the first words of the log line in one table of `server/live.mjs` (queue, engine, jobs, messages, tasks, other). A check fails when the server writes an action that the table does not know. Rows hold ids only.
- Every 15 seconds while the page is visible and was used in the last 2 minutes, else every 60; never while hidden; at once when it is looked at again. The customer's page every 30 seconds.
- It sends the page event `gh:changed` (`detail` is the answer above) and, for a customer, the existing `gh:customer-changed` (`dist/staff-crm-kit.js:53`). Each screen listens in the part that owns its file (section 12) and reads only the line that changed. An own save is applied from its own answer and skipped when it comes back.
- Nothing is redrawn under a finger: the rules of `dist/staff-command.js:266-330` (wait while a form, menu or drag is in use) move to `dist/staff-desk.js` for all screens. Versions decide a conflict: the second person gets 409 and sees who changed it.

### 6.5 Screens that stay and what they get
| Screen | Change |
|---|---|
| Apply queue | Filter by customer; sort by fit, CV score or longest waiting; both scores in the row; ticks with one Decline for many; the CV panel inside; "Approve and take" when the advert was seen open in the last 24 hours; the apply pack is read only when a role is opened; after an action one row is replaced; the number on the tab comes from a count |
| Customer window, Overview | State, Start or Pause, last run, and "Settings" that opens the sheet of Control. Its own boxes for daily limit and goal go. The two switches (consent in Details, running here) stay two values but show as one sentence that names the one that is off |
| Settings | The row "Apply Desk" and "Cloud runs a day" move to Defaults; a link stays |
| Jobs found, Details | Sections 8 and 4.5 |

## 7. CV with scores, timelines, links
### 7.1 The CV panel, `dist/staff-cv-panel.js`
One component for Jobs applied, CVs and Apply queue. Pages come from the viewer that exists (`dist/staff-cv-view.js:42-63`, six pages, inside the strict security rules).

```
[ Version 3, today 14:08 v ]   ( 88 )  Good · ATS Hound      Goal 85, lowest 60
+-----------------------+      Technical skills  18 of 20   #########-
|  page 1 of 1          |      Abilities          9 of 11   ########--
|                       |      Other words       11 of 13   ########--
|                       |      In the advert, not in the customer's facts: Power BI, Looker   Show all 6
+-----------------------+      ok Job title   ok Degree   ok Pages 1 of 1   ok Wording   ! Audit 78 of 80: one date is missing
[ PDF ] [ Word ] [ Letter ]    [ Improve CV ]   Compare with [ Version 2 v ]   Run 14:00 · Advert · HR contacts 2
```

- `GET /api/staff/cvs/:id` answers `cv` {id, filename, createdAt, bytes, word, letter, runId, rules}, `customer` {id, name}, `role` {id, company, role, jobUrl, decision, queue}, `score` {scorer, value, goal, lowest, parts [{name, pct, got, total}], keywords {found, total}, matched, missing, checks [{name, ok, note}], audit {score, verdict}, pages}, `versions` [{id, createdAt, value}], `own` (id of the customer's own CV) and `contacts` (how many of that employer).
- The ring has the number, the word and the scorer, never colour alone. A part without data is left out; an older CV says "No details for this version". A check with an unknown name is shown as it came.
- Compare puts two versions, or the CV and the customer's own one, side by side with the change in score and the words won and lost; on a phone one at a time.
- "Improve CV" opens a note box and makes the order `cv`. It is off while an order is open and says "Asked at 14:02".

### 7.2 Timelines, `dist/timeline.js` and `dist/timeline.css`
Both pages use the same two drawings, so the files hold no name of a tool. **Strip:** steps with `state` done, now, todo or end; an ended application shows only the steps it reached and one cross. **List:** what comes next first (hollow dot, red when late), then newest first, six entries and "Show more", Dublin days, text over 140 characters folded. An entry is `{at, day, timed, topic, kind, title, text, who, ref, next, late}`; `ref` is the address of the record.

| Timeline | Where | Made from |
|---|---|---|
| Customer (team) | New tab Timeline in the customer window, in place of "Everything recorded" (`tabOf` sends the old name `timeline` there). Topics: Jobs, CVs, Applications, Employer, Messages, Service, Runs, Team | `staff_activity`, `match_decision_events`, `application_status_events`, `application_cv_versions`, `application_updates`, `job_mail_events`, `engine_runs`, `applydesk_runs`, `hiring_contact_sends`, `support_messages`, `intro_calls`, `staff_tasks`, `customer_services`, `service_deliverables`. Ahead: interviews, follow-ups, end of the service, end of the work permission |
| Role (team) | CV panel, Jobs applied, Apply queue | The same tables, one role: found (by whom, fit), CV versions with scores, decision, moves in the queue, taken by, sent, employer, HR message, tasks |
| Run | Sheet in Control | `steps_json`, `waits_json`, and what carries its `run_id` |
| Role (customer) | Role sheet on their page | What they may see today, plus every employer message and the interview |

Each table is its own statement in one batch (`readTogether`, `server/common.mjs:200`), 50 rows each and older ones on request, because D1 allows only 5 parts in one compound SELECT. The Worker merges them and skips log lines that repeat a table row.

### 7.3 Links between records
| From | To | By |
|---|---|---|
| Role | Run, CV versions, queue row, advert, tasks, support messages, interview, HR contacts | `run_id`, `match_id`, address of the advert, domain of the employer |
| CV | Role, run, version of the settings | `match_id`, `run_id`, `rules` in the report |
| Run | Its roles and CVs, the order that asked for it | `run_id`, `order_id` |
| Task, support message | Customer and role | New columns; a task without them is found by `contact_email` as today |
| Advert in Jobs found | The customers who have it | `matches.url`, `job_fits` |

Addresses: `/staff#customers?customer=&tab=jobs&job=` and `/staff#apply-queue?match=` exist and stay; new are `#control?run=`, `#jobs-found?job=`, `#hiring-contacts?role=` and `#tasks?task=`. For the customer `/dashboard#applications?job=<role>` is read today (`dist/customer-jobs.js:56-70`) and is now also written.

## 8. Found jobs reach each customer's list
1. **When.** A step `jobs-fill` of the check, at most 8 calls, up to 4 customers each time, the one that waited longest first. It keeps `{since, after, rev}` in `automation_state` (`jobs-fill:<customer>`) and writes it only when it moved. A change of roles, places or settings starts that customer again from the first open job.
2. **Which jobs.** One statement reads jobs changed since then whose title holds all words of one of the customer's roles (`jfRoleWords`, `server/scrape-studio.mjs:275-285`), at most 100. The `+` keeps SQLite on the index `job_finds_updated_idx`:

```sql
SELECT j.id, j.title FROM job_finds j WHERE (j.updated_at, j.id) > (:since, :after) AND +j.status = 'open'
  AND EXISTS (SELECT 1 FROM json_each(:roles) r WHERE NOT EXISTS (SELECT 1 FROM json_each(r.value) w WHERE instr(j.title_words, w.value) = 0))
  AND NOT EXISTS (SELECT 1 FROM job_fits f WHERE f.candidate_id = :customer AND f.job_id = j.id)
  ORDER BY j.updated_at, j.id LIMIT 100
```

3. **Stops before any score:** the team may not act for the customer now (`applydeskEligibleFor`); advert closed or past its date; employer left out; another place and not remote; a language the customer does not list; sponsorship needed and refused; the same address, or employer and title within 90 days (`server/applydesk-autopilot.mjs:724-777`); skipped or undone before.
4. **Score 0 to 100:** title 50, level 15 (8 when not stated), place and way of working 15 (8), skills 15 (8), fresh 5 within 7 days and 3 within 30, minus 10 to 25 for a kind the team declined before. Under the customer's lowest fit nothing is stored. Reasons are short facts: "Title fits", "Dublin", "Level not stated".
5. **What happens.** *Suggest* (default): a line in Jobs found and "+9" in Control. *Add*: the best become roles in Ready to decide, up to the daily number, and none while twice the daily limit already waits. The step never sets a decision or a CV, so the customer sees nothing (`CUSTOMER_PREPARING`, `server/customer-dashboard.mjs`). `matches.source` is "Jobs found", the fit is saved as an agent's.
6. **Control over it.** Jobs found has "Jobs for [customer v]" with Suggested, Added and Skipped, ticks, "Add 8 roles" and "Skip"; "12 added for A. Example at 09:05 · Undo". Undo closes only roles without decision, CV and application and says "9 taken off. 3 stay because the team has worked on them." A skipped or undone job never comes back by itself.
7. **Closed adverts.** Suggestions disappear. With `autoClose` a role that nobody decided or took closes with a note and can be put back for 24 hours. Only Studio's `closed` counts, never `dropped`, which means "not in the list any more".
8. **Asking Studio.** The form gets dropdowns for place, level, way of working, age, where to look and repeat, a list of titles, and shows progress. Starting it from a customer fills in only the title, never the town. The recommended standing request is all wanted titles, place Ireland, twice on weekdays; the team reads the list before it leaves.
9. **Order of release:** GradHarbour first, then Studio; both old and new pairs are tested. In Studio: richer search and look (S1), more facts for each job (S4), progress in a thread of its own and a look every 2 minutes in place of 10 (S5, `gradharbour_team.py:23`, `tests/test_connect_gradharbour.py:273`), and `seen` (S7).

## 9. The customer's dashboard
Five tabs stay. Nothing asks for an approval; no score, note, reason, run or tool name reaches the page (`server/check-customer-page.mjs`, `check-team-only.mjs`).

| What | Exactly |
|---|---|
| Three repairs first | An update "Interview" or "Offer" counts as that step, not as "Employer replied" (`server/customer-services.mjs:227`): one function for page, reports and refund check (`server/founder-ops.mjs:107-113`). A sent letter from `cover_letter_text` shows (`:194`). "The CV we sent" only from the version stored with the application (`:201`) |
| Role sheet, top to bottom | Step; **what happens next** in one sentence; interview (day, time and zone, format, place or link, with whom, "Add to calendar", "Book a 1-on-1"); what we sent (CV, letter, confirmation, advert); one history with every employer message, 20 at most; "Ask about this role" and "Stop this application" |
| The sentences | In preparation: "We are preparing this application." Applied: "We watch for an answer." Reply: "We read the message and tell you if you need to do something." Test: "The employer asks you to take a test. Check your email for the link." Interview: "Your interview is on <day>." Interview over: "We wait for the result. How did it go? Tell us." Offer: "Congratulations. Talk to us before you answer, if you like." Ended: "This one is finished. Work on your other roles goes on." |
| Reading view | CV pages through the shared `dist/cv-pages.js`, loaded only when opened, letter as text, "Download" beside both |
| Addresses | Opening a role sets `#applications?job=<role>`, Back closes it; emails and report lines link to the role |
| Overview | One line: "This week: 3 in preparation, 7 sent, 2 answers. Goal 10." "Month" is the calendar month everywhere |
| Support and 1-on-1 | Dropdown "About": General or one of the roles |
| Up to date by itself | Section 6.4. The doubled Refresh and light/dark entries go |

## 10. Liquid Glass and dropdowns
New tokens join the two token blocks of `dist/glass.css` (light `:11-81`, dark `:83-153`), one on a line, because `check-dashboard-look.mjs` reads them there.

| Token | Light | Dark |
|---|---|---|
| `--g-thick` (menus, sheets' heads) | `rgb(250 250 252 / .86)` | `rgb(30 30 32 / .86)` |
| `--g-rim` (light along the top edge) | `rgb(255 255 255 / .65)` | `rgb(255 255 255 / .08)` |
| `--g-hair` (outline, .5px) | `rgb(60 60 67 / .14)` | `rgb(255 255 255 / .1)` |
| `--g-float` (shadow) | `0 10px 36px -12px rgb(0 0 0 / .22), 0 1px 2px rgb(0 0 0 / .06)` | `0 10px 36px -12px rgb(0 0 0 / .8), 0 0 0 .5px rgb(255 255 255 / .08)` |
| `--g-scrim` (behind a sheet) | `rgb(0 0 0 / .28)` | `rgb(0 0 0 / .52)` |
| `--g-small` (small grey text on glass) | `#515154` | `#b5b5ba` |

- One class, `.g-float`: `--g-thick`, the existing `--g-blur`, `--g-hair`, `inset 0 1px 0 var(--g-rim)`, `--g-float`, radius 18 px, sheets 24 px. Calculated worst case over pure black or white behind: ink 11.8 and 10.8 to 1, `--g-small` 5.5 and 5.3. The blue is only 3.9 and 3.8, so on glass it is a mark or an icon, never small text. The chosen line has ink text and a blue check mark.
- Reduced transparency, `prefers-contrast: more` and browsers without blur get `--g-solid` with a clear border; `forced-colors` gets the system's colours. Each new glass part joins the list at `:264-267`.
- **Gets glass:** the bars that have it; the menus `.c-menu`, `.s-menu`, `.cd-pop`; dropdown panels; search palette; bulk bar; toast; tooltip; the customer window's head with its tabs; the head of a sheet; the shade behind it. **Never:** cards, tables, forms, bodies of sheets, timelines, CV pages.
- The rules at `:249-254` paint menus and dialogs solid with high weight and must change. A menu inside a glass bar must be a popover in the top layer, or the blur shows nothing behind it.
- **Dropdown rule:** up to four choices of up to 11 characters are buttons side by side, everything else is a dropdown. A short list is the native `select`. Search or several choices is one new part, `pick` in `dist/staff-pick.js`: keyboard, 44 px lines, a sheet on a phone. Codes are stored, not labels; an unknown old value stays as "Other: ...". Labels only, no example text.
- **Boxes that become dropdowns, team:** target roles, places, city, languages, employment types, programme, availability, industries, subject (`dist/staff-customer-setup.js:17-39, 129`); employers to leave out, with suggestions from `job_finds`; place and employer in Jobs found (`staff-jobs-found.js:94, 163`); employer and place in "Add a job" (`staff-customer-jobs.js:171-175`); "Something is wrong" (`staff-customer-account.js:65`); why a job was closed; the filters of Automations; the customer, then the role of a task (`staff-tasks.js:393-402`); reply time (`staff-settings.js:326`: 4 hours, 1 day, 2 days); all of 6.2. **Customer:** "About" in Support and 1-on-1, the period in Reports from 13 reports on.

## 11. Speed and automation, by time saved
| # | Change | Saves | Cost on the Free plan | Part |
|---|---|---|---|---|
| 1 | ApplyJet every hour from 08:00 to 22:00 by one command; boards read once for all; quick gates in one program; the PDF made once | Up to half a day for each role | Runs a day from 50 to 200 for 10 customers (`crm.mjs:50`, limit 500), and only a customer with work takes one | 4, 9 |
| 2 | Found jobs go to the lists by themselves | A look and a press for each job and customer | 8 calls a check; about 7,200 written rows a day at 100 customers (guess) | 7 |
| 3 | One reminder for all waiting roles every 4 hours within support hours, in place of one email for each role after 24 hours (`applydesk-autopilot.mjs:911-934`, pattern `:1571`) | Up to 20 hours for each role | Fewer calls than today | 3 |
| 4 | Ready customers start by themselves, new ones first; off until a founder turns it on; an expired visa still blocks | Hours to days for a new customer | One start a check, 8 calls | 3, 5 |
| 5 | Live screens instead of Refresh and whole answers each minute | Every Refresh, double work on one role | 3 screens for 8 hours 5,760 questions, 50 customers for 10 minutes 1,000 | 2 |
| 6 | Studio's look counts as "advert open", dead adverts close, "Approve and take" | Two or three presses for each role | One call for each 500 links | 6, 7 |
| 7 | Questions sent together with the session; no question twice (`account-menu.js:87`, `staff-customers.js:196`, `staff-funnel.js:8`); overview and funnel in one batch each; session, account and role in one statement | Opening Operations: from 55-60 calls to about 20 (estimate), one round trip less on both pages | Fewer calls | 2 |
| 8 | The check every 2 minutes in the same cron slot (`wrangler.jsonc`, `server/worker.mjs:374-376`) | 3 minutes for each event; mailboxes 2.5 times as often | 720 runs a day. Only after part 3: today each check reads whole tables, about 30,000 rows at 5,000 applications and 20,000 roles, which every 2 minutes is 21 million a day against 5 million allowed. The five indexes and a state filter in the reminders (`q.state IN (...)`) end that | 2 |
| 9 | Preload lines for scripts; Contacts, Settings, Canvas and Workflow loaded when opened (195 of 823 KB) | First opening and the first after each release | None | 2 |

All questions of one day (screens, customers, 1,000 beats, 720 of Studio, 720 checks) are under 10 % of the 100,000 requests.

## 12. The parts: nine pull requests

- **Built side by side, no common file inside a group:** {1, 3, 4}, then {2, 6}, then {5, 7}, then 8, then 9. Merged and released in the order of their numbers inside a group; 1 comes first, because from then on a new check runs by itself.
- **Every part:** all checks pass, two customers in every new test, the migration goes live before the Worker, the release sets the submission switch to false as every release does today. Going back is one `wrangler rollback`; migrations stay (`docs/RELEASE.md:26`).
- Part 3 creates the new server files as small working shells (`engine-staff`, `live`, `cv-panel`, `job-fits`), wires them once into `server/build.mjs:125`, `server/staff.mjs` and `server/worker.mjs`, and counts their routes. So the later parts fill their own file and do not meet in the shared ones. All server files share one scope after the build: function names must be unique.

**1. Repairs, shared parts, look.** Size M. After: nothing. Founder's OK: no.
Brings: the three repairs of section 9; the wrong label "Note to the customer" on a team note in Pipeline (`dist/staff-command.js:848, 940, 950, 1085`); "Applications are off" in place of "Details missing" (`dist/staff-customer-kit.js:63`); dead code out (`staff-command.js:1173-1319`); limits of the scores in one file; `.g-float`; `pick`; the dropdowns of section 10 without Control's; `checks.yml` runs every `server/check-*.mjs` by pattern (the slow `check-applydesk-browser` still beside the others; `check-staff-settings` and `check-staff-keyboard`, which other checks start today, once on their own).
Files: `.github/workflows/checks.yml`, `scripts/run-checks.sh`; `dist/` glass.css, staff.html (texts), staff-crm-kit.js, staff-customer-kit.js, staff-pick.js (new), staff-command.js, staff-customer-setup.js, staff-customer-account.js, staff-customer-jobs.js, staff-jobs-found.js, staff-tasks.js, staff-automations.js, customer-job.js; `server/` customer-services, customer-dashboard, customer-mail, founder-ops.
Tests: command-centre (`:470-472`), cv-checker (`:125`), dashboard-look (contrast of the new tokens), customer-page (`:141, :155-156`), customer-services, customer-wording, desk-screens.

**2. Fast start and live screens.** Size M. After: 1 and 3. Founder's OK: yes, for the joined read of session, account and role (access).
Brings: section 6.4 and rows 5, 7, 8 and 9 of section 11.
Files: `server/` live, worker, build (preload lines), staff (`:91`), agents (`:976`), account-auth (`:54`), customer-services (`founderOverview`, `:495`), funnel-growth (`:127`); `wrangler.jsonc` (cron); `dist/` live.js (new), portal.js, staff.js, staff-command.js, staff-customers.js, staff-funnel.js, account-menu.js, staff-desk.js, customer-details.js, staff.html, dashboard.html; `docs/OPERATIONS.md`.
Tests: new `check-live` (every action has an area, a customer sees a number only, nothing is asked while hidden), module-urls (`:49-60`), email-login (`:248`), free-plan-limits (opening Operations at most 25 calls), security.

**3. Engine data and contract.** Size L. After: nothing. Founder's OK: yes, for the pause rule (engine switch) and the deletion list.
Brings alone: a pause that stops at once; one reminder every 4 hours; indexes that end the whole-table reads; an agent link that takes beats, orders, evaluations, facts and more CV quality.
Files: `drizzle/0048_engine_link.sql` and the journal; `server/` engine-settings, engine-link, the four shells, build, staff, worker, agents, applydesk-autopilot, crm, application-admin, forget, retention, automations (step `start`, off), ops-alerts; `docs/DATA-MODEL.md`, `docs/AGENT-LINK.md`.
Tests: new `check-engine-link` (two customers, two keys, lapsed lease, double press, pause, late end, foreign role, scraper key 403), agent-link (old schema unchanged), applydesk-autopilot, automations, free-plan-limits, customer-isolation, application-service (export, deletion).

**4. The folder `applyjet/`.** Size L. After: nothing; its tests against the server need 3. Founder's OK: no, nothing uses it yet.
Brings: section 5. A team member can run it by hand for one made-up customer against a local copy.
Files: `applyjet/**`, `scripts/update-applyjet.py`, `.github/workflows/applyjet.yml`, `server/check-apply-desk-data.mjs`, `.gitignore`, `docs/APPLYJET.md`.
Tests: the job of section 5, `update-applyjet.py --check`, the data guard with a planted customer folder.

**5. Control.** Size L. After: 1, 2, 3. Founder's OK: yes, start and pause for many customers and the switch "Start ready customers".
Brings: sections 6.1 to 6.3, the facts in Details, the dropdown for the reply time.
Files: `dist/` staff-control.js and .css (new), staff-engine-sheet.js (new), staff.html, staff-settings.js, staff-command.js (engine card), staff-customer-overview.js, staff-customer-setup.js; `server/engine-staff.mjs`.
Tests: new `check-staff-control` in a real browser (phone and desktop, keyboard, 409, preview equals result, 100 customers within 8 calls), staff-settings, command-centre, customer-window, customer-setup, staff-roles.

**6. CV panel and Apply queue.** Size M. After: 1 and 3. Founder's OK: no.
Brings: section 7.1 and the row Apply queue of 6.5; the queue follows `gh:changed`.
Files: `dist/` staff-cv-panel.js (new), staff-cv-view.js, staff-apply-queue.js, staff-apply-queue-rules.js, staff-customer-jobs.js, staff-customer-cvs.js, staff-customers.css; `server/` cv-panel, cvs, applydesk-autopilot.
Tests: new `check-cv-panel` (old CV without parts, unknown check name, foreign CV 404), applydesk-queue-page (`:119, :196`), applydesk-autopilot, customer-window, cv-pdf.

**7. Found jobs to each list.** Size L. After: 3 (and 6 for the scores in the queue). Founder's OK: yes, for adding and closing by itself, and the deletion list.
Brings: section 8, with "Suggest" as default.
Files: `drizzle/0049_jobs_to_lists.sql` and the journal; `server/` job-fits, scrape-studio, automations, retention, backup, application-admin; `dist/` staff-jobs-found.js and .css; `docs/SCRAPE-STUDIO.md`, `docs/DATA-MODEL.md`; a pull request of its own in Scrape Studio.
Tests: new `check-job-fits` (no decision and no CV set, twice adds nothing, Undo leaves decided roles, `dropped` closes nothing, the customer's page is the same before and after, the list that leaves holds none of the marked test names), scrape-studio (old and new Studio), free-plan-limits.

**8. Timelines, links and the customer's dashboard.** Size L. After: 5, 6 and 7. Founder's OK: no.
Brings: sections 7.2, 7.3 and 9.
Files: `dist/` timeline.js, timeline.css, cv-pages.js (new, the page drawing taken out of staff-cv-view.js), staff-cv-view.js, the customer-*.js files, dashboard.html, staff.html, staff-customer-window.js, staff-customer-jobs.js, staff-customer-account.js, staff-tasks.js, staff-control.js (sheet of a run); `server/` customer-file, customer-links, customer-reports, customer-dashboard, customer-services, customer-mail, customer-view, crm-tasks, candidates, support-inbox, application-jobs, application-admin.
Tests: customer-page, customer-dashboard, customer-view, customer-file, customer-window, team-only, no-customer-approval, customer-wording, crm.

**9. The switch-over.** Size M. After: all. Founder's OK: yes (engine, submission switch, removing the old folder).
Brings: ApplyJet every hour, the old two-hour routine off the same day; first one made-up customer, then one real customer, then all. Then texts, documents, checks and module names by script, the four places of decision 16 first; `apply-desk/` and its job go; `wrangler.jsonc:70` says "false".
Files: `wrangler.jsonc`, `apply-desk/` (removed), `checks.yml` (job `apply-desk`), `server/applydesk-*.mjs` (renamed) with `server/build.mjs`, the five checks named in section 5, the texts in `dist/staff*.js` and `staff.html`, `AGENTS.md`, `CLAUDE.md`, `docs/`.
Tests: all checks; agent-link with the old and the new schema; ops-alerts, automations and staff-settings with rows that hold the old spelling; one full day with the made-up customer before a real one.

## 13. Risks, and what is left out
- **Two tools at once** would block each other's leases and use the daily limits twice. The old routine stops the day ApplyJet starts.
- **More roles than the team can decide.** Filling and writing stop at two days of waiting work for each customer (`READY_DAYS`, `aj/tools/batch.py:39`).
- **Not measured:** 10 ms of processor time for the grid at 200 customers and for `jobs-fill`; opening times; blur on old phones. Part 2 and 5 print the time in their checks; the grid then reads 50 customers a page.
- **Submission switch.** `wrangler.jsonc:70` says "true" since a founder's written OK of 15 December, `AGENTS.md:46` wants false, and each release sets false by hand. One forgotten step turns it on (question 5).
- **The scorer is newer.** The same CV can score differently after the switch, so each score names its scorer, and old scores stay as they are.
- **Unproven:** ApplyJet's tests in a subfolder, the connector against the live site, a required check named after the job `apply-desk` (guess). Parts 4 and 9 prove them in this order.
- **A computer that is off** stops Scrape Studio and `watch`; Control shows it and orders wait 24 hours.

**Left out on purpose:** ApplyJet's own dashboard, HTTP interface and chat (Operations takes their place); other AI providers, other CRMs, its form filler and mail reader (they send customer data away or press Submit); own stages, fields and accent colours, a CV editor in the browser, priority, labels and a responsible person (nobody asked); scores or runs for customers; approving many CVs at once; WebSockets or a second service (15 seconds is enough); a list of wishes sent to Studio from customers' data; Studio in the cloud, Irish permit list, interview preparation texts (own orders, own sources); renaming tables.

**For the founders:** (1) Official job titles only, or ApplyJet's fitted titles for some customers? (2) Lowest ATS score 60 with goal 85 for everybody? (3) Found jobs: Suggest for a week, then Add from 70? (4) May ready customers start by themselves with the existing "has started" email, on which day does the old routine stop, and where does ApplyJet run every hour? (5) May `wrangler.jsonc:70` say "false"?
