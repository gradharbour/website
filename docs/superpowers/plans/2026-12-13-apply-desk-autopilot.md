# Apply Desk Autopilot Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One Start/Pause Apply Desk button per paying customer, a cloud run every 2 hours that finds roles and writes
CVs through the agent link, team approval under the customer's standing OK, an Apply queue with clear states, and
notifications whenever a person is needed.

**Architecture:** The website (Cloudflare Worker `www`, D1 `gradharbour`) gains one migration, one server module
`server/applydesk-autopilot.mjs`, new agent-link and staff routes, and UI in the Customers tab and a new Operations
"Apply queue" view. The cloud run is a Claude Code routine on `gradharbour/website` that runs `apply-desk/autopilot.py`
plus the existing Apply Desk scripts in temporary folders outside the repo. Email tracking and reminders run inside the
existing 5-minute `automationTick`, gated by `automation_state`, so no new cron.

**Tech Stack:** Worker JS modules bundled by `node server/build.mjs`; D1 SQL migrations in `drizzle/`; node check
scripts `server/check-*.mjs` (run by `sh ../run-checks.sh .` and `.github/workflows/checks.yml`); plain JS in `dist/`;
Python 3 + pytest in `apply-desk/`.

**Spec:** `docs/superpowers/specs/2026-12-13-apply-desk-autopilot-design.md`

## Global Constraints

- Migrations only add (`drizzle/0032_applydesk_autopilot.sql`); never drop or rewrite a column.
- `GRADHARBOUR_SUBMISSIONS_ENABLED` stays `false`; the server engine's sending is untouched.
- Nothing solves, skips or outsources CAPTCHAs, one-time codes, sign-ins or account creation. "Needs a person" items
  are only ever done by a team member.
- No software submits on job boards. Changed by Deepak 13 Dec: LinkedIn Easy Apply / Indeed Apply roles get route
  `job-board` and a team member applies by hand in the customer's own account after consent
  `gradharbour-account-access-v1`; without it the customer clicks (Waiting on customer). Max 5 job-board a day per
  customer inside the daily cap. See "Job boards" at the end.
- The cloud run never approves. Approval is the customer's own, or a named team member's under the standing OK.
- Team approval requires consent `gradharbour-team-decides-v1` on record; without it the customer approves each job.
- The team-decides switch is refused for everyone while setting `applydesk.teamDecidesLive` is false. It becomes true
  only by the owner after Deepak's written OK of the new public wording (Task 11).
- No customer file, base CV, real CV, key or token in the repo. Temporary run folders live under the OS temp dir and
  are deleted at the end of each customer's run.
- Every write is audited (`auditStaff` for staff, `agentRecord`/activity log for agents).
- Daily cap per customer: default 12 tailored CVs (raised from 8 on 15 Dec 2026, master prompt Phase 0), range 1–20.
- Codes from portals never travel by WhatsApp or chat; customers answer through their dashboard only.
- Form boxes carry labels only, no example text.
- Customer accounts (Deepak, 13 Dec 2026): every application uses the customer's own email. Portal accounts
  (Workday and similar) are made with the customer's email; their passwords live only in the encrypted portal vault
  (Task 13). Software never types a password or a code: the apply-assistant stops, and the team member signs in,
  creates the account or enters the code. Email codes are read from the customer's connected mailbox and shown to
  that team member (Task 14); SMS codes go to Waiting on customer.
- Job email (Deepak, 13 Dec 2026): each customer creates a NEW Gmail just for job applications and connects it
  (one per customer, the existing `job_mailboxes`). Every application, portal account and code uses that address;
  both the customer and the team track replies there. The backend reads the connected mailboxes of ALL customers,
  not one. Apply Desk shows "Connect job email" until it is connected.
- Our inbox (Deepak, 13 Dec 2026): customer queries emailed to support@gradharbour.com are read by the backend
  (Task 15).
- Execution order: Tasks 1-6, then 17, 13, 14, 15, 16, 18, 19, then 7-12 (hardening added 13 Dec, see
  "Hardening" at the end).
- Languages (Deepak, 13 Dec 2026): never apply to a role that requires a European or other non-English language
  (German, French, Spanish, Italian, Dutch, Portuguese, Polish, Nordic languages, and the rest of `LANGS`) unless the
  customer names that language in their form or CV. Such roles are dropped with reason `language`. The customer's
  languages = English + every language named in their form text or CV text.
- Parallel customers: default 4 workers per run (setting `applydesk.parallel`, 1–8); one temp folder per customer
  named by its id; one lease per customer per step; no record may cross customers (server and runner both check).
- State names (exact, shown in UI): Found, Dropped, Ready to decide, Ready to apply, Needs a person,
  Waiting on customer, Applied, Reply, Closed.
- Needs-a-person reasons (exact ids): `captcha`, `sign-in`, `account`, `code`, `unreadable`.
- Time limits: Ready to decide 24 h; Ready to apply 24 h; Needs a person 4 h reminder, 24 h to owner; Waiting on
  customer 24 h reminder, 72 h back to Needs a person; Applied 7-day follow-up; interview/info reply 4 h.

## Review Focus

1. A customer whose paid service ends mid-run: roster drops them; a run already holding a lease must get 403 on the
   next write, and the button must show Service ended. Test in Task 2.
2. A team member approves a role while the customer approves the same role from the dashboard: one approval wins,
   one audit row, no 500. Test in Task 3.
3. A Needs a person item marked twice (two runs, or run plus team): exactly one staff task and one email. Test in
   Task 5.
4. Standing OK withdrawn while roles sit in Ready to decide: team-approve then returns 409 and those roles show the
   customer's own Approve again. Test in Task 3.
5. Two customers in one run: a record carrying customer A's match id, CV id or application sent with customer B's id
   and email is rejected (403/404) and nothing is written. Tests in Task 2 and Task 9.
6. A customer with no connected mailbox: email tracking skips them without errors, and the control says
   "Email tracking off". Test in Task 6.

---

### Task 1: Autopilot table, state and Start/Pause API

**Files:**
- Create: `drizzle/0032_applydesk_autopilot.sql`
- Create: `server/applydesk-autopilot.mjs`
- Modify: `server/index.mjs` (or the staff router that dispatches `/api/staff/candidates/:id/*`) and `staffNeed`
- Create: `server/check-applydesk-autopilot.mjs`; Modify: `.github/workflows/checks.yml` (add the check after
  `check-whatsapp.mjs`)

**Interfaces:**
- Produces: tables
  - `applydesk_autopilot(candidate_id TEXT PK REFERENCES candidates(id), running INTEGER NOT NULL DEFAULT 0 CHECK (running IN (0,1)), daily_cap INTEGER NOT NULL DEFAULT 8 CHECK (daily_cap BETWEEN 1 AND 20), team_decides INTEGER NOT NULL DEFAULT 0 CHECK (team_decides IN (0,1)), team_consent_at TEXT, team_consent_by TEXT, team_consent_channel TEXT CHECK (team_consent_channel IS NULL OR team_consent_channel IN ('form','email','call')), team_consent_note TEXT CHECK (team_consent_note IS NULL OR length(team_consent_note) <= 500), version INTEGER NOT NULL DEFAULT 1, updated_by TEXT NOT NULL, updated_at TEXT NOT NULL)`
  - `applydesk_queue(match_id TEXT PK REFERENCES matches(id), candidate_id TEXT NOT NULL REFERENCES candidates(id), state TEXT NOT NULL CHECK (state IN ('ready-to-decide','ready-to-apply','needs-person','waiting-customer','applied','closed')), reason TEXT CHECK (reason IS NULL OR reason IN ('captcha','sign-in','account','code','unreadable')), route TEXT, decided_by TEXT, decided_at TEXT, task_id TEXT, reminded_at TEXT, escalated_at TEXT, state_at TEXT NOT NULL, updated_at TEXT NOT NULL)` + index `(state, state_at)`
  - `applydesk_runs(id TEXT PK, candidate_id TEXT NOT NULL, agent TEXT NOT NULL, started_at TEXT NOT NULL, finished_at TEXT NOT NULL, found INTEGER, dropped_json TEXT, built INTEGER, avg_ats INTEGER, errors_json TEXT)` + index `(candidate_id, finished_at)`
- Produces: `autopilotState(db, env, candidateId) -> Promise<{state: 'ready'|'missing-cv'|'needs-consent'|'no-facts'|'running'|'paused'|'service-ended', missing: string[], teamDecides: boolean, dailyCap: number, version: number, mailbox: boolean}>`
- Produces: `GET /api/staff/candidates/:id/autopilot` → `{autopilot: <autopilotState>}`;
  `PUT` same path body `{action:'start'|'pause'|'cap', version, dailyCap?}` → `{autopilot}`; needs permission `ops`.

- [ ] **Step 1: Write failing checks** in `server/check-applydesk-autopilot.mjs` (same harness style as
  `check-customer-setup.mjs`): `start refused without CV` (409, message names "CV"), `start refused without paid service`
  (state `service-ended`), `start works when ready` (state `running`, one `auditStaff` row "Apply Desk started"),
  `stale version 409` ("Someone else changed Apply Desk for this customer. Reload to see it."), `pause works`,
  `cap outside 1-20 → 422`, `bookings role → 403`.
- [ ] **Step 2: Run** `node server/check-applydesk-autopilot.mjs` — Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the migration and `server/applydesk-autopilot.mjs`. `ready` requires
  `application_permissions.mode='active'`, a live service in `AGENT_STAGE_SERVICES.find`, no deletion request, and
  profile roles + locations filled (else `no-facts`). `mailbox` is true when the customer has a connected job mailbox
  (same test `jobMailboxAccess` uses).
- [ ] **Step 4: Run** the check and `node server/build.mjs` — Expected: PASS, build OK.
- [ ] **Step 5: Commit** `feat(applydesk): autopilot switch, queue and run tables`.

### Task 2: Agent link: roster fields, base CV, run summary

**Files:**
- Modify: `server/agents.mjs` (`agentRoster`, `agentRoute`), `docs/AGENT-LINK.md`
- Test: `server/check-agent-link.mjs` (extend)

**Interfaces:**
- Consumes: `autopilotState` (Task 1).
- Produces: roster people gain `autopilot: boolean, teamDecides: boolean, dailyCap: number, builtToday: number`.
- Produces: `GET /api/agent/people/:id/cv` (header `X-Candidate-Email`) → the base CV bytes, `content-type` as stored,
  CSP `default-src 'none'; sandbox`; 404 "No CV on file."; logged with `agentRecord` kind `cv-read`.
- Produces: `POST /api/agent/runs` body `{candidateId, startedAt, finishedAt, found, dropped:{fit,ats,closed,'job-board',duplicate,language}, built, avgAts, errors:[string<=200]x<=20}` → `{id}`.
- Produces: match sync record accepts optional `route` (https URL) and `needsPerson` (one of the reason ids); stored in
  `applydesk_queue` with state `ready-to-decide`.

- [ ] **Step 1: Failing checks**: `roster shows autopilot only for running`, `cv read needs key and matching email`
  (401/404), `cv read logged`, `runs rejects >20 errors (422)`, `match with needsPerson creates queue row`,
  `service ended mid-run → next sync 403` (Review Focus 1), `cross-customer: A's match id / CV id / application under
  B → rejected, nothing written` and `cv read with A's id and B's email → 404` (Review Focus 5).
- [ ] **Step 2: Run** `node server/check-agent-link.mjs` — Expected: FAIL on new cases.
- [ ] **Step 3: Implement**; agents may only read the CV of people in their roster with `autopilot: true`.
- [ ] **Step 4: Run** the check — Expected: PASS. Update `docs/AGENT-LINK.md` with the three additions.
- [ ] **Step 5: Commit** `feat(agent-link): autopilot roster, base CV read, run summary`.

### Task 3: Standing OK and team approval

**Files:**
- Modify: `server/applydesk-autopilot.mjs`, `server/candidates.mjs` (`decideMatch` path), customer dashboard script that
  renders matches (`dist/dash-*.js` file holding the Approve button)
- Test: `server/check-applydesk-autopilot.mjs`

**Interfaces:**
- Produces: `PUT /api/staff/candidates/:id/autopilot` actions `team-on` `{channel, note, version}` and `team-off`
  `{version}`; `team-on` refused 409 "The new public wording is not live yet." while setting
  `applydesk.teamDecidesLive` is false; records consent `gradharbour-team-decides-v1`.
- Produces: `POST /api/staff/apply-queue/:matchId/decide` `{decision:'approve'|'decline'}` (permission `ops`) →
  sets `matches.decision` exactly as `decideMatch` does (same trigger, same CV-version rule), writes
  `applydesk_queue.decided_by/decided_at`, state `ready-to-apply` or `closed`.
- Dashboard: for team-decides customers a pending match shows "Our team is reviewing this role" instead of Approve.

- [ ] **Step 1: Failing checks**: `team-on refused while wording not live`, `team approve without consent 409`,
  `team approve without review CV 409`, `team approve closed job 409`, `team approve sets decision and decided_by`,
  `team and customer approve same match: one decision event, no 500` (Review Focus 2), `team-off then team approve 409`
  (Review Focus 4).
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement**; use a conditional `UPDATE matches SET decision='approved' ... WHERE id=? AND decision='pending'`
  so the second approver gets "Already decided." (200, no change).
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(applydesk): standing OK and team approval`.

### Task 4: Apply queue API and state moves

**Files:**
- Modify: `server/applydesk-autopilot.mjs`; Test: `server/check-applydesk-autopilot.mjs`

**Interfaces:**
- Produces: `GET /api/staff/apply-queue?state=` → `{items:[{matchId, candidateId, customer, company, role, state, reason, route, cvId, waitedHours, takenBy}], counts:{<state>: n}}`, Needs a person first, oldest first.
- Produces: `POST /api/staff/apply-queue/:matchId/move` `{to:'needs-person'|'waiting-customer'|'applied'|'closed', reason?, note?}`;
  allowed moves only those in the spec table (anything else 409 "This role cannot move from X to Y.");
  `applied` creates the application through the existing application record path.
- Produces: `applydeskMove(db, env, user, matchId, to, extra) -> Promise<queueRow>` used by Tasks 5 and 6.

- [ ] **Step 1: Failing checks**: one per allowed move, one forbidden move, `queue order`, `waitedHours`.
- [ ] **Step 2–4:** run (FAIL), implement, run (PASS).
- [ ] **Step 5: Commit** `feat(applydesk): apply queue and state moves`.

### Task 5: Notifications when a person is needed

**Files:**
- Modify: `server/applydesk-autopilot.mjs`, `server/automations.mjs` (new event), `server/customer-links.mjs` use of
  `serviceMailSend`; Test: `server/check-applydesk-autopilot.mjs`, `server/check-automations.mjs`

**Interfaces:**
- Consumes: `applydeskMove` (Task 4), `crmTaskMailJob` (crm-tasks), `serviceMailSend(env,{idempotencyKey,to,subject,body})`.
- Produces: on entering `needs-person`: one `staff_tasks` row (title `Apply Desk: <company> needs a person (<reason>)`,
  assignee = setting `applydesk.owner` or first `ownerEmails(env)`, due today, notes with the queue link), its
  task-assigned email, `applydesk_queue.task_id` set. Re-entering with `task_id` set and the task not done makes nothing new.
- Produces: automation event `'applydesk.needs_person': { step: 'applications', fields: ['reason'], label: 'Apply Desk needs a person' }`
  with a source query over `applydesk_queue` rows entering `needs-person`.
- Produces: action `ask-customer` on the move endpoint (`to:'waiting-customer'`): one email to the customer, subject
  `Quick step needed for your <company> application`, body names the employer and what is needed and says to answer in
  the dashboard; idempotency key `applydesk-ask:<matchId>:<state_at>`; a support thread message on their dashboard.
- Produces: `applydeskReminders(env, at)` called from `automationTick`: Needs a person 4 h → reminder email to assignee,
  24 h → owner (`escalated_at`); Waiting on customer 24 h → one customer reminder, 72 h → back to `needs-person`;
  Ready to decide / Ready to apply 24 h → assignee reminder. Each fires once (columns `reminded_at`, `escalated_at`).
- Produces: three failed runs in a row for one customer (from `applydesk_runs.errors_json`) → one owner task.

- [ ] **Step 1: Failing checks**: `needs-person makes one task and one email`, `marked twice → still one task`
  (Review Focus 3), `automation event fires with reason filter`, `ask-customer sends one email`, `reminders fire once each`
  (fake clock), `72 h returns to needs-person`, `three failed runs → one owner task`, `check-customer-tracking still sees 3 crons`.
- [ ] **Step 2–4:** run (FAIL), implement, run (PASS) — also `node server/check-automations.mjs`.
- [ ] **Step 5: Commit** `feat(applydesk): notifications when a person is needed`.

### Task 6: Email tracking and follow-up from the tick

**Files:**
- Modify: `server/job-messages.mjs` (`jobReadReplies`), `server/automations.mjs` (`automationTick`),
  `server/applydesk-autopilot.mjs`; Test: `server/check-applydesk-autopilot.mjs`

**Interfaces:**
- Produces: `applydeskMailTick(env, at)`: runs at most every 60 min (key `applydesk_mail_at` in `automation_state`; Deepak's process checks mail every 30-60 min),
  calls `jobReadReplies(env, email)` for every customer with a connected job mailbox (all customers, not only
  running ones; at most 25 mailboxes per tick, oldest-read first, so every mailbox is read at least hourly), and also matches Apply Desk
  applications (by employer domain + thread) — recorded through `addApplicationUpdate` with `source:'email'`.
  Interview and information-request replies move the queue row to Reply and create a task due in 4 h.
- Produces: follow-up: an application 7 days old with no update → one task "Follow up: <company>" (dedupe key
  `applydesk-follow:<applicationId>`).

- [ ] **Step 1: Failing checks**: `mail tick runs once per 60 min`, `no mailbox → skipped, no error` (Review Focus 5),
  `interview reply → Reply + task`, `follow-up once at 7 days`.
- [ ] **Step 2–4:** run, implement, run.
- [ ] **Step 5: Commit** `feat(applydesk): email tracking and follow-up`.

### Task 7: Customers tab control and customer file panel

**Files:**
- Modify: `dist/staff-customers.js` (`card(row)`, `openWorkspace`), `dist/staff-premium.css`, `server/customer-services.mjs`
  (`founderProgress` adds `autopilotState` per row)
- Test: browser test on the local preview (`gh-cvp` style config, new name `gh-auto` port 8928)

**Interfaces:**
- Consumes: Task 1 GET/PUT, Task 3 `team-on/off`, Task 4 queue counts.
- Produces: on each paying customer card: state chip (exact words: Ready to start, Missing CV, Needs consent,
  Missing facts, Running, Paused, Service ended) and one button Start Apply Desk / Pause Apply Desk; disabled with the
  reason when not ready. Customer file "Apply Desk" panel: last run, found / built / average ATS, applied this week vs
  goal, Email tracking on/off, daily cap, standing OK (record / withdraw with channel select and note box, label only).

- [ ] **Step 1:** Build, start preview, confirm button absent (RED by eye: screenshot).
- [ ] **Step 2:** Implement; rebuild; restart preview.
- [ ] **Step 3:** Browser test twice: start, pause, stale version message, missing CV disabled state, standing OK
  refused while wording not live; narrow 375 px.
- [ ] **Step 4:** `sh ../run-checks.sh .` — Expected: all pass.
- [ ] **Step 5: Commit** `feat(staff): Apply Desk button and panel`.

### Task 8: Operations Apply queue view

**Files:**
- Create: `dist/staff-apply-queue.js`; Modify: `dist/staff.html` (tab "Apply queue" with red count), `dist/staff-premium.css`,
  `server/check-static-assets.mjs` if it lists dist files

**Interfaces:**
- Consumes: Task 4 GET/move, Task 3 decide, `cvView(href, filename)` from `dist/staff-cv-view.js`.
- Produces: filter chips by state with counts; rows show customer, role, company, state, reason, waited, taken by;
  actions per state: Approve / Decline (Ready to decide, team-decides customers only), Take, Open portal (new tab,
  `rel=noopener`), Mark needs a person (reason select), Ask the customer, Mark applied, Close.

- [ ] **Step 1–5:** RED screenshot, implement, browser test twice (every action, a forbidden move message, the red
  count drops after Take), full checks, commit `feat(staff): Apply queue view`.

### Task 9: Cloud run glue script

(Deepak, 13 Dec 2026: "i already have agents for every step". The steps themselves are his job-hunt-cloud agents,
ported in Task 10; this task is only the glue around them.)

**Files:**
- Create: `apply-desk/autopilot.py`, `apply-desk/tests/test_autopilot.py`; Modify: `apply-desk/applydesk/link.py`
  (add `cv(lk, candidate_id, email) -> bytes`, `report_run(lk, summary: dict) -> str`)

**Interfaces:**
- Consumes: Task 2 endpoints; existing `applydesk/link.py`, `applydesk/core.py` (`read_profile`, `client_dir`), `push/sync.py`.
- Produces: `python autopilot.py roster` → JSON list of running people with `builtToday < dailyCap`, plus `parallel`.
- Produces: `python autopilot.py prepare <candidate_id> --out <tempdir>`: writes the customer folder the agents read
  (profile.md, record.md = form facts + CV text via pypdf/python-docx, base_resume.md, answers.md, status.csv, jobs/);
  refuses a path inside the repo and a non-empty folder. profile.md `languages:` = english + every language from
  `LANGS` named in the form text or the CV text (e.g. a "Languages: English, German (B2)" line, "fluent in French").
- Modify: `apply-desk/applydesk/vendor/companies.py` `LANGS`: add romanian, ukrainian, slovak, bulgarian, croatian,
  serbian, slovenian, lithuanian, latvian, estonian, irish (irish matched only with fluent/native/speaking context,
  never from a title or company name alone, so "Irish market" or "Irish Life" do not drop a role).
- Dropped reason `language` is counted in the run summary (`dropped.language`); the server accepts it (Task 2).
- Produces: `python autopilot.py route <url>` → one of `none|captcha|sign-in|account|code|unreadable|job-board`
  from the advert page (form markers, known ATS hosts); `job-board` is a route to the team (not dropped).
- Produces: `python autopilot.py guard <folder> <records.json>`: exit 1 if any record's candidate id or CV path is not
  this folder's own customer (folder holds `.candidate` with its id).
- Produces: `python autopilot.py report <candidate_id> <summary.json>`.
- Produces: `python autopilot.py workers --parallel N`: prints the next N customers to hand to N coordinator workers,
  each with its own `tempfile.mkdtemp(prefix='applydesk-<candidate_id>-')` folder; `cleanup <folder>` deletes it.

- [ ] **Step 1: Failing tests**: `prepare refuses repo path`, `prepare refuses non-empty folder`, `prepare builds
  record from form and CV text`, `roster filters cap`, `route detects recaptcha/hcaptcha/turnstile markup as captcha`,
  `route linkedin easy apply → job-board (kept, not dropped)`, `report posts summary` (requests mocked at the HTTP boundary only),
  `two workers get separate folders`, `guard rejects a record with another customer id`, `guard rejects a CV path
  from another folder`, `German required + no German in form or CV → dropped language`, `German required + CV says
  German (B2) → kept`, `"Irish market" in advert → kept`, `"fluent Irish speaker required" → dropped language`.
- [ ] **Step 2: Run** `python -m pytest -q apply-desk/tests` — Expected: FAIL on new tests, 43 old pass.
- [ ] **Step 3–4:** implement, run — Expected: all pass.
- [ ] **Step 5: Commit** `feat(apply-desk): cloud autopilot glue`.

### Task 10: Deepak's agents, per customer, and the routine prompt

**Files:**
- Create: `apply-desk/.claude/agents/{coordinator,scout,screener,resume-writer,resume-qa,ats-hound,cover-letter-writer,tracker,inbox-monitor,apply-assistant}.md`
  ported from `C:/Users/DAS/Documents/job-hunt-cloud/.claude/agents/` (same steps, same rules: prompt v5, humanise,
  25 keywords 95%+, ATS Hound 85%+ aim 90+, 2 pages, max 3 tries).
- Create: `apply-desk/AUTOPILOT.md` (the routine prompt).
- Create: `apply-desk/method/` — Deepak's working method, ported from `C:/Users/DAS/Documents/job-hunt-cloud/` with
  every fact about Deepak replaced by "the customer's record" (Deepak, 13 Dec 2026: "take most inputs of working from
  Deepak's Job Hunt method of applying"): `dashboard_workflow.md` (the step order; it wins over anything else, as in
  his repo), `workflow.md`, `resume_rules.md`, `sources.md`, `portal_playbook.md` (how Workday, Greenhouse, Ashby,
  Lever, iCIMS forms are filled), `ats_hound.md`, and `prompts/` `jd_analysis.md`, `humanise.md`, `cover_letter.md`.
  Not ported: `candidate_profile.md` (his facts), `outreach.md` and the cold-email/referral prompts (outreach is out
  of scope), `mission_control_reel_spec.md`, `agents.md` (replaced by the ported agent files).
- Create (vendored, unchanged except paths): `apply-desk/applydesk/vendor/{jd_fetch,keyword_score,firecrawl,linkedin_scan}.py`
  from job-hunt-cloud `tools/`; `page_fill.py` only with a LibreOffice fallback (the cloud has no Microsoft Word) —
  if the fallback is not exact, keep `pagecount.py` and note it. Not vendored: `gmail_scan.py` (the website reads the
  customer's mailbox), HQ tools (`dash_queue`, `hq_promote`, `tts_server`, `insights`, `agent_log`, `selfcheck`,
  `check_agents`, `tracker` — the website is the tracker).
- Every agent file points to `method/dashboard_workflow.md` for the step order and to the other method files for the
  rules, the same way his agents point to his docs.
- Test: `apply-desk/tests/test_agents.py`

**Deepak's process, per customer (sent 13 Dec 2026 from his job-apply session; his own facts become the customer's):**
1. Search: Indeed, LinkedIn last 7 days, Greenhouse/Ashby/Lever boards, career sites. Skip roles that need a
   language the customer has not named in their form or CV (German, French and the rest), roles closed to the customer's permission (from their form, e.g. citizen-only), too senior,
   closed postings, and duplicates already on their dashboard.
2. Read the advert: must-haves, years, location, salary, apply route; flag sign-in/account/CAPTCHA/code steps.
   Confirm the posting is still open before writing a CV.
3. CV: prompt v5, true facts only, real job titles plus a short role-fit label in brackets, current employer as in
   the record, black text, plain words, X-Y-Z bullets, 2-3 projects from the customer's pool, max 2 pages, never a
   visa or permission line.
4. Humanise. 5. Score: ATS Hound minimum 85, aim 90+, only add keywords that are true.
6. Decide: team (standing OK) or customer.
7. Apply on the employer's own site in Chrome (apply-assistant with a team member): always fill Education; standard
   answers from the customer's answers.md; tick required consents, leave marketing opt-ins unticked; 220-300 word
   tailored cover letter if there is a field; any sign-in/account/CAPTCHA/code goes to Needs a person; never send emails.
8. Log: after the thank-you page, Mark applied (follow-up +7 days set automatically), close the tab.
9. Monitor: the customer's application mailbox every 60 min; interview, assessment and information-request replies
   notify the team; rejections and confirmations are recorded only.
Outreach (referral asks, recruiter emails) is not part of the autopilot.

**Port rules (each agent file):**
- Takes one customer folder path as its input; reads facts only from that folder's `record.md`, never from any other
  file; writes only inside that folder.
- Contains no fact about Deepak or any real person (no name, employer, results, email, phone).
- tracker: writes through `push/sync.py` to the website (agent link), not a local tracker; runs `autopilot.py guard`
  before every sync.
- inbox-monitor: reads only the customer's connected application mailbox through the website; never Deepak's Gmail.
- apply-assistant: used by a team member from the Apply queue in Chrome; fills from the folder's answers and CV;
  stops at any login, code, CAPTCHA or account step and tells the team member to mark the item Needs a person with
  the matching reason; never presses the final Submit without the team member.
- coordinator: per run: `roster` → `workers --parallel N` → for each worker in parallel: take lease → `prepare` →
  scout → screener (+ `route`) → resume-writer → resume-qa/ats-hound (≤3 tries) → cover-letter-writer when the form
  has a letter field → tracker (sync match with route/needsPerson) → `report` → `cleanup` → release lease.
- `AUTOPILOT.md` repeats the Global Constraints verbatim and tells the routine to run the coordinator.

- [ ] **Step 1: Failing tests** in `test_agents.py`: `every listed agent file exists`, `no agent file contains
  Deepak's facts` (scan for his name, employers and email from a deny-list in the test), `every agent names the
  customer folder as its only fact source`, `apply-assistant mentions each needs-person reason id`, `method/ files hold none of Deepak's facts` (same
  deny-list), `every method file and vendored tool listed above exists`, `vendored keyword_score extracts 25 keywords
  from a sample advert`.
- [ ] **Step 2–4:** run (FAIL), port the agents, run (PASS).
- Test customer (Deepak, 13 Dec 2026: "use me as a customer as example"): the local dry run also seeds Deepak as a
  customer on the local preview only, from `C:/Users/DAS/Documents/GradHarbour Project/_test-customers/deepak-shebani/details.json`
  and his current resume from `Documents/JobApps` (copied into the temp folder at run time). Never committed, never
  sent to the live site; checks in the repo use made-up people only.
- [ ] **Step 5:** Local dry run against the local preview with a test agent key and seeded customers `demo` and
  `wf-c2` in parallel (`--dry-run` for find); Expected: one run summary row per customer, each customer's queue rows
  only under their own id, both temp folders gone. Repeat once with a needs-person route; Expected: one task, one
  email in the local mail log.
- [ ] **Step 6: Commit** `feat(apply-desk): Deepak's job-hunt agents per customer + routine prompt`.
- The routine itself (cron `0 */2 * * *`, repo `gradharbour/website`) is created only after deploy and Deepak's OK.

### Task 11: Public wording draft (gated)

**Files:**
- Create: `docs/legal/2026-12-13-team-decides-wording.md` (current line and proposed line for Terms, FAQ, homepage,
  Services, Data privacy; the fourth consent text "Our team chooses the roles and applies for you without asking each
  time. You can switch this off at any time.")
- No `dist/` legal page changes in this PR. A follow-up PR applies the wording and the owner flips
  `applydesk.teamDecidesLive` after Deepak's written OK.

- [ ] **Step 1:** Write the draft. **Step 2:** Commit `docs: draft team-decides public wording (needs Deepak's OK)`.

### Task 12: Docs and full verification

**Files:** `docs/OPERATIONS.md` (Apply Desk button, Apply queue, states, notifications), `docs/AGENT-LINK.md` (Task 2).

- [ ] **Step 1:** Update docs. **Step 2:** `sh ../run-checks.sh .` twice and `python -m pytest -q apply-desk/tests`
  twice — Expected: all pass both times. **Step 3:** Commit `docs: Apply Desk autopilot operations`.

### Task 13: Portal accounts vault (encrypted, per customer)

(Deepak, 13 Dec 2026: portal passwords are kept in an encrypted vault in GradHarbour.)

**Files:**
- Modify: `drizzle/0032_applydesk_autopilot.sql` (add table; 0032 is not applied anywhere yet)
- Create: `server/applydesk-vault.mjs`; Modify: `server/staff.mjs` (routes, `staffNeed`), `server/application-admin.mjs`
  (delete with the customer), `server/build.mjs`
- Create: `server/check-applydesk-vault.mjs`; Modify: `.github/workflows/checks.yml`

**Interfaces:**
- Produces: table `applydesk_portal_accounts(id TEXT PK, candidate_id TEXT NOT NULL REFERENCES candidates(id), host TEXT NOT NULL CHECK (length(host) <= 200), login_email TEXT NOT NULL, secret_enc TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_by TEXT NOT NULL, updated_at TEXT NOT NULL, last_revealed_at TEXT, UNIQUE(candidate_id, host))`.
- Secret: `GRADHARBOUR_PORTAL_VAULT_KEY` (32+ chars, set by Deepak with `wrangler secret put`). Missing or short → every
  vault route answers 503 "The portal vault is not set up yet." and nothing is stored.
- Encryption: AES-GCM, key = SHA-256 of the secret, fresh 12-byte IV per write, additional data = JSON
  `[id, candidate_id, host]` (a row copied to another customer or host cannot be decrypted). Same shape as
  `jobEncrypt` in `server/job-mailbox.mjs`; reuse its base64 helpers.
- Produces: `GET /api/staff/candidates/:id/portal-accounts` → `{accounts:[{id, host, loginEmail, createdAt, updatedAt, lastRevealedAt}]}`
  (never the secret); `PUT /api/staff/candidates/:id/portal-accounts` body `{host, loginEmail, password}` (password
  8..200 chars; host = bare hostname; loginEmail must equal the customer's connected job mailbox address, else 422 "Use the
  customer's job email for portal accounts."; no connected job mailbox → 409 "Connect the customer's job email first."); `POST /api/staff/candidates/:id/portal-accounts/:accountId/reveal`
  → `{password}` with `cache-control: no-store`; `DELETE` same path.
- Who: list and save need `ops`; reveal needs role owner or admin, or a team member who holds the `apply` lease for
  that customer; everyone else 403. Every save, reveal and delete writes `auditStaff` ("Portal password saved /
  viewed / deleted", host only, never the password). Passwords never appear in logs, errors or the activity text.
- Deletion: rows are deleted with the customer (customer deletion path), before `candidates`.

- [ ] **Step 1: Failing checks**: `no key → 503, nothing stored`, `save then list hides secret`, `reveal returns the
  saved password for owner`, `reveal 403 for bookings role and for a team member without the lease`, `row copied to
  another customer cannot be decrypted`, `wrong login email → 422`, `every reveal audited without the password`,
  `customer deletion removes accounts`, `password text never in staff_activity`.
- [ ] **Step 2–4:** run (FAIL), implement, run (PASS), full suite.
- [ ] **Step 5: Commit** `feat(applydesk): encrypted portal accounts vault`.

### Task 14: Email codes from the customer's mailbox

**Files:**
- Modify: `server/applydesk-autopilot.mjs`, `server/job-messages.mjs` (read helper only), `server/staff.mjs`
- Test: `server/check-applydesk-autopilot.mjs`

**Interfaces:**
- Consumes: the customer's connected job mailbox (`jobMailboxAccess`, gmail.readonly), Task 4 queue and leases.
- Produces: `POST /api/staff/apply-queue/:matchId/code` → `{code, from, receivedAt}` or 404 "No code yet. Try again
  in a minute." Reads only messages received in the last 30 minutes whose sender domain matches the queue item's
  portal host or a known portal sender list (myworkday.com, workday.com, greenhouse.io, lever.co, ashbyhq.com,
  smartrecruiters.com, successfactors.com, taleo.net, icims.com); extracts a 4–8 digit or 6–10 character code next
  to "code", "verification" or "one-time".
- Who: only the team member holding the `apply` lease for that customer, or owner; others 403. Only for items in
  `needs-person` with reason `code` or `account`. Each view writes `auditStaff` "Portal code viewed" (host only, never
  the code). The code is not stored anywhere.
- UI contract (Task 8): the code shows on the queue item for 15 minutes, then hides.

- [ ] **Step 1: Failing checks**: `code read for lease holder`, `403 without lease`, `only last 30 minutes`, `sender
  must match portal host or known list`, `no mailbox → 404 with message`, `view audited without code`, `wrong state 409`.
- [ ] **Step 2–4:** run (FAIL), implement (Gmail calls mocked at the fetch boundary as existing mailbox checks do),
  run (PASS), full suite.
- [ ] **Step 5: Commit** `feat(applydesk): email codes for the team member`.

### Task 15: support@gradharbour.com read into Operations

(Deepak, 13 Dec 2026: "any queries sent to us as well".)

**Files:**
- Create: `server/support-inbox.mjs`; Modify: `server/index.mjs` (Worker `email(message, env, ctx)` handler next to
  `fetch` and `scheduled`), `server/build.mjs`, `wrangler.jsonc` (no binding is needed to receive; note the Email
  Routing rule in docs), `docs/OPERATIONS.md`
- Modify: `drizzle/0032_applydesk_autopilot.sql` (add table)
- Create: `server/check-support-inbox.mjs`; Modify: `.github/workflows/checks.yml`

**Interfaces:**
- Produces: table `inbound_mail(id TEXT PK, message_id TEXT UNIQUE, from_address TEXT NOT NULL, subject TEXT, body TEXT CHECK (body IS NULL OR length(body) <= 20000), candidate_id TEXT REFERENCES candidates(id), support_message_id TEXT, enquiry_id TEXT, attachments INTEGER NOT NULL DEFAULT 0, received_at TEXT NOT NULL)`.
- Produces: `supportInbound(message, env) -> Promise<void>`: reads the raw stream once, parses headers and the
  text/plain part (quoted-printable and base64; HTML-only mail → tags stripped), drops attachments (count kept).
  No npm package (the repo has none): a small parser in this file.
- Matching: sender = a customer's sign-in email or connected job mailbox address → a `support_messages` row on that
  customer (shows in their dashboard support thread and Operations); otherwise a new public enquiry (existing
  `public_enquiries` path) marked source `email`. Duplicate `Message-ID` → ignored.
- Forward a copy to the owner email (`ownerEmails(env)[0]`) with `message.forward` only when that address is a
  verified Email Routing destination; failures are logged, never thrown.
- Spam guard: messages failing SPF/DKIM per `Authentication-Results` (header present and fail) or over 1 MB are
  stored as `rejected` (no thread, no enquiry).
- Deletion: rows go with the customer.
- What Deepak does: turn on Email Routing for gradharbour.com and add the rule support@ → Worker `www`.

- [ ] **Step 1: Failing checks**: `customer email → support thread`, `job mailbox address → same customer`,
  `unknown sender → enquiry`, `duplicate Message-ID ignored`, `quoted-printable and base64 decoded`, `HTML-only
  stripped`, `attachment counted not stored`, `SPF fail → rejected`, `forward failure does not throw`,
  `customer deletion removes inbound rows`.
- [ ] **Step 2–4:** run (FAIL), implement, run (PASS), full suite.
- [ ] **Step 5: Commit** `feat(support): read support@ mail into Operations`.

### Task 16: Application answers (what portal forms ask)

(Deepak, 13 Dec 2026: "what more info you need for new columns like visa status or salary expected or notice
period". Today's form has name, roles, locations, work authorisation text, authorised yes/no, sponsorship, minimum
salary, availability text, experience, facts, skills, exclusions, reusable answers, industries, commute, work modes,
seniority, employment types, LinkedIn, daily limit. Portals also ask the fields below.)

**Files:**
- Modify: `server/application-service.mjs` (`serviceProfile`), the customer setup form in `dist/application-service.js`
  (new section "Application answers"), staff customer file edit if it edits the same profile, `apply-desk/autopilot.py`
  `prepare` (writes them into `answers.md`), `server/form-details.mjs` (labels for Operations)
- Test: `server/check-customer-setup.mjs` (or the check covering `serviceProfile`), `apply-desk/tests/test_autopilot.py`

**New fields (all in `profile_json`, so no migration; labels only in the form, no example text):**

| Key | Label | Type / allowed values | Required to start Apply Desk |
|---|---|---|---|
| `phone` | Phone | +353… or international, 7–20 digits | yes |
| `city` | City or county | text ≤ 80 | yes |
| `visaType` | Visa or residence status | `eu-eea-uk`, `stamp-4`, `stamp-1g`, `stamp-2`, `critical-skills`, `general-employment`, `other` | yes |
| `visaExpiry` | Permission valid until | date, required unless `eu-eea-uk` or `stamp-4` | if shown |
| `noticePeriod` | Notice period | `immediate`, `1-week`, `2-weeks`, `1-month`, `2-months`, `3-months` | yes |
| `startDate` | Earliest start date | date, optional | no |
| `expectedPay` | Expected salary (EUR per year) | integer 1–10,000,000, must be ≥ `minimumPay` when both set | yes |
| `currentTitle` | Current job title | text ≤ 120 (blank if not working) | no |
| `currentEmployer` | Current employer | text ≤ 120 | no |
| `educationLevel` | Highest education | `secondary`, `certificate`, `bachelor`, `master`, `phd`, `other` | yes |
| `educationSubject` | Subject | text ≤ 120 | yes |
| `educationSchool` | College or university | text ≤ 160 | yes |
| `educationYear` | Year finished | 1960–2035 | yes |
| `languages` | Languages and level | list of {language, level `A1`…`C2` or `native`} ≤ 10 | no (English assumed) |
| `relocate` | Willing to relocate | `yes`, `no` | no |
| `drivingLicence` | Full driving licence | `yes`, `no` | no |
| `portfolio` | Portfolio or website | https URL | no |
| `diversity` | Diversity questions | `prefer-not` (default) or `answer-own` (team asks the customer each time) | no |

Rules:
- Visa fields are for portal questions only; never on a CV or cover letter (Global Constraints).
- Expected salary is what the team types when a form asks; minimum salary stays the filter.
- `autopilotState` adds `missing` item "Application answers" (state `no-facts`) until the required fields are filled.
- The language rule (Task 9) uses `languages` first, then languages named in the CV.
- `prepare` writes every field into `answers.md` under the labels above, which the apply-assistant reads.

**Details checklist (Deepak, 13 Dec 2026: "make a check list of information we need to ask customers, and it can be
updated with new info"):**
- `GET /api/me/details-checklist` (customer) and `GET /api/staff/candidates/:id/details-checklist` ('ops') return
  `{items:[{key, label, group, status:'done'|'missing'|'out-of-date', why}], complete, required, updatedAt}`.
- Groups and items, in this order: **Contact** (phone, city, job email connected), **Right to work** (visa type,
  permission valid until, sponsorship), **Job wanted** (target roles, locations, work modes, seniority, minimum pay,
  expected pay, notice period, start date, exclusions), **Background** (CV uploaded, experience, confirmed facts,
  skills, education level/subject/school/year, current title/employer, languages), **Links** (LinkedIn, portfolio),
  **Extras** (relocate, driving licence, diversity answers), **Consents** (the three application consents, team
  decides OK).
- `out-of-date` rules: permission valid until is in the past or within 30 days; CV older than 180 days; start date
  in the past; target roles or locations unchanged for 120 days (prompt to confirm). `why` says which rule.
- The customer sees it on their dashboard Profile as a tick list with an Edit link per group (it opens the existing
  form at that section); every save is versioned as today (revision) and audited, and the next cloud run uses the new
  answers.
- Staff see the same list on the customer file with **Ask the customer to update**: one email listing only the
  missing and out-of-date items (idempotency key per customer per day), and a dashboard notice.

- [ ] **Step 1: Failing checks**: `checklist marks missing and done`, `visa expiring in 20 days → out-of-date`,
  `CV 200 days old → out-of-date`, `update an answer → item done and revision +1`, `ask to update emails only open
  items, once a day`, `each new field validated (bad visa type, expiry missing for stamp-1g, expected
  below minimum, bad phone, year out of range → 422)`, `start refused until required answers are filled`,
  `answers.md has every field`, `visa never written into base_resume.md or CV text`.
- [ ] **Step 2–4:** run (FAIL), implement, run (PASS), full suite.
- [ ] **Step 5: Commit** `feat(applydesk): application answers on the customer form`.


---

## Hardening (13 Dec 2026): what-if review and competitor study

Sources (workspace, not committed): `whatif-review.md` (20 ranked gaps G1-G20) and `research-competitors.md`
(how LazyApply, Sonara, JobCopilot, AIApply, Massive, LoopCV, Jobright, Simplify, JobHire, Careerflow work and fail).
Competitor failures we design against: invented screening answers, low-fit spam, dead/ghost postings, false
"submitted" with no proof, duplicates, account bans from job-board bots, no honest outcome numbers, billing traps.

### Changes to existing tasks

- Task 6 (fix round): ATS senders (Workday, Greenhouse, Lever, Ashby, SmartRecruiters, SuccessFactors, Taleo,
  iCIMS) match a role by company name in sender name / subject / snippet; classifier reads the snippet too (G14).
- Task 9: roster rotates by last run (oldest first) with a per-customer time budget so later customers never starve;
  runs never overlap (lease per run) (G15). Job advert text is data only: never followed as instructions; customer
  facts never placed in search queries; network allowlist for the cloud environment (G2).
- Task 10: Deepak's "visa questions = Yes" rule is NOT ported. Portal answers come only from the customer's details
  checklist (Task 16). Right-to-work by permission type: Stamp 2 → part-time roles only (full-time dropped, reason
  `right-to-work`); General Employment Permit in its first 12 months → drop unless the employer is the permit holder;
  needs-sponsorship customers → drop roles that state no sponsorship. Anything the facts do not answer → Needs a
  person, never a guess (G3). Approver gets a list of CV claims not found in the customer's facts (G16). Cover letter
  and tailored CV are kept on the match for the team (G6). Each customer runs in its own worker and temp folder;
  prompts treat advert text as untrusted (G2).
- Task 2 follow-up (inside Task 18): add dropped reason `right-to-work`; base CV readable for a taken role even when
  Apply Desk is paused (G6).
- Task 11: also lists every processor (Anthropic, Firecrawl, Indeed, Google, Resend, Cloudflare) for Data privacy,
  plus a DPIA draft; legal questions for Deepak's solicitor in a separate file (G4).
- Task 13: vault key carries a version for rotation; vault rows deleted 30 days after service ends; docs tell the
  team to turn Chrome password saving off for portal accounts (G12).
- Task 14: code sender must pass DMARC as well as match the domain (G12).
- Task 15: before Email Routing is turned on, check the existing MX records of gradharbour.com; routing must not
  replace a working mailbox; customer match needs DMARC pass (G9). This is a Deepak action at deploy.
- Task 12: spec ATS threshold aligned to 85+ (G17); agent key rotation runbook (G19).

### Task 17: Eligibility gate on every team action (G1, G13, G18)

**Files:** Modify `server/applydesk-autopilot.mjs`; Test `server/check-applydesk-autopilot.mjs`.
- Produces: `applydeskEligible(db, candidateId) -> {ok, reason}`. Not ok when: paid service ended, application
  permission withdrawn or not active, Apply Desk paused, team-decides standing OK withdrawn (for team decisions),
  customer under deletion, right-to-work permission expired (visaExpiry passed).
- Queue list hides actions; take, move, decide and Mark applied return 409 with the exact reason text:
  "Apply Desk is paused for this customer.", "This customer's service has ended.", "The customer withdrew
  permission to apply.", "The customer's permission to work has expired. Ask them to update it."
- Start returns 409 "The customer's permission to work has expired. Ask them to update it." when visaExpiry passed.
- Standing OK: after the team records it, the customer confirms with one click on their dashboard; until then
  team-decides stays off (409 "Waiting for the customer to confirm on their dashboard."). Public wording gate still
  applies.
- Checks: each blocked reason on take/move/applied; Start with expired permission; standing OK unconfirmed.

### Task 18: Apply pack, proof and no duplicates (G6, G8, G16; competitor rules 2, 3, 5)

**Files:** Modify `server/applydesk-autopilot.mjs`, `server/agents.mjs`; Test `server/check-applydesk-autopilot.mjs`.
- Apply pack per role (`GET /api/staff/apply-queue/:matchId/pack`, taker or owner): job link, tailored CV, cover
  letter, the portal answers from the details checklist, claims not in the customer's facts, and the portal account
  row (no password; reveal stays in Task 13).
- Before take: posting re-checked as open by the last run within 24 h, else 409 "Check the posting is still open
  first." with a "Still open" button that records who checked.
- No duplicates: same customer + same employer (normalised name or domain) applied in the last 90 days → the role is
  Dropped with reason `duplicate` and the team sees why; dedupe by URL stays.
- Mark applied requires proof: confirmation number, or the text "Confirmation screen seen" ticked plus the portal
  confirmation email found later by the mail tick. Without either: 422 "Add the confirmation number or tick that you
  saw the confirmation screen."
- A take extends while the pack is open (renew on each pack read), so it cannot lapse mid-apply.

### Task 19: Health, digests and honest numbers (G5, G7, G10, G11, G20; competitor rule 7)

**Files:** Modify `server/applydesk-autopilot.mjs`, `server/automations.mjs`; Test `server/check-applydesk-autopilot.mjs`.
- Watchdog: no cloud run summary for 6 h while any customer is running → one owner task "Apply Desk cloud run has
  stopped" (keyed, one open at a time).
- Mailbox health: a mailbox whose read fails with an auth error → mark disconnected, Apply Desk control shows
  "Reconnect job email", customer gets one email asking to reconnect (once per 24 h), owner task once.
- Needs a person digest: per-item staff tasks stay; the team email becomes one digest per hour listing new items
  (not one email per item). Code items (reason `code`) are flagged "Live: call the customer now" and do not use the
  24 h / 72 h Waiting on customer timers; a code is never stored, and a customer reply containing a code is not
  saved into support messages.
- Customer weekly digest (Monday 09:00 Dublin, once per week): roles applied, replies, interviews, with the counts
  behind each rate; started/paused notices when Apply Desk is switched on or off; a customer can stop a role before
  it is applied ("Not for me" on their dashboard → Closed).

### Questions only Deepak can answer (not blocking the build)

1. Employment Agency Act 1971: does GradHarbour need an employment agency licence, and may it charge job seekers?
   Ask a solicitor before charging for Apply Desk.
2. Google OAuth verification for Gmail read/send scopes: needed before more than 100 users; testing-mode tokens
   expire after 7 days. Start the verification (privacy policy, demo video, security assessment for restricted scopes).
3. Billing: plain pricing, renewal email 7 days ahead, one-click cancel, pro-rata refund (competitor billing traps).

### Job boards (Deepak, 13 Dec 2026): team member applies by hand

- Task 2 follow-up (in Task 18): match sync with route `job-board` creates a queue row like other routes; the
  dropped reason `job-board` stays only for boards we cannot reach at all.
- Task 9/10: the run prepares job-board roles (CV, answers) but never opens LinkedIn/Indeed apply forms; the
  coordinator counts job-board roles against a per-customer cap of 5 a day inside the daily cap.
- Task 13: vault allows host linkedin.com and indeed.com with the customer's own login email for that site;
  "Signed in to LinkedIn for <customer>" / "Signed in to Indeed for <customer>" audit on reveal.
- Task 16: consents group gains `gradharbour-account-access-v1` (customer's written OK for the team to sign in to
  their LinkedIn/Indeed, with the risk text); missing → job-board roles go to Waiting on customer with "Apply now".
- Task 17: take/move/applied for a job-board role without that consent → 409 "The customer has not allowed the team
  to use their LinkedIn or Indeed account."
- Task 8: queue row shows "LinkedIn Easy Apply" or "Indeed Apply" and a button "Open the job" (no automation).
- Task 11: wording states the account use and its risk.

### LinkedIn uses the customer's personal email (Deepak, 13 Dec 2026)

A customer's LinkedIn account is on their personal email, not the job Gmail. Plan:

1. Sign-in: the vault row for linkedin.com holds the personal login email (already allowed, Task 13).
2. Replies: in onboarding the customer adds the job Gmail to LinkedIn as a second, confirmed email (LinkedIn sends
   the confirmation link to the job Gmail; the customer clicks it). On every Easy Apply form the team member picks the
   job Gmail as the contact email, so recruiter emails land in the job Gmail and the mail tick tracks them (Task 6).
   Checklist item (Task 16): "Job email added to LinkedIn" (done / missing), ticked by the team after a test.
3. Sign-in codes: LinkedIn sends new-device codes to the primary (personal) email, which we never read. The role goes
   to Needs a person reason `code` with "Ask the customer for the LinkedIn code". The customer types the code into a
   one-time "Code for our team" box on their dashboard; only the team member holding that role sees it; it is kept
   in memory/KV for at most 10 minutes, never written to D1, never in support messages, email, WhatsApp or chat;
   the customer gets a dashboard alert and an email (no code in it) asking them to open the dashboard. Optional: the
   customer may make the job Gmail their primary LinkedIn email, then codes are read through Task 14 instead.
4. LinkedIn messages: recruiter InMail and Easy Apply status notices go to the personal email and LinkedIn inbox,
   which we do not scrape. The team member checks the customer's LinkedIn inbox whenever signed in to apply and
   records any reply by hand ("Add update"). The customer may add a Gmail filter forwarding mail from
   linkedin.com to the job Gmail (optional, guided in the checklist); forwarded mail is then tracked like any other.
5. Indeed: recommend the customer creates (or moves) their Indeed account on the job Gmail, so Indeed Apply
   confirmations, employer messages and codes all reach the tracked inbox. If they keep a personal-email Indeed
   account, the same rules as LinkedIn (2-4) apply.

Owners: Task 14 (dashboard code box, 10-minute expiry, taker-only view, audit "LinkedIn code shown to <member>"
without the code), Task 16 (checklist items: job email added to LinkedIn, Indeed on job email, optional forward
filter), Task 18 (apply pack shows "Use <job Gmail> as the contact email"; "Add update" by hand for LinkedIn
messages).

### CV file hygiene (Deepak, 13 Dec 2026: "avoid metadata from resume")

Deepak pointed to github.com/AhmadHassan-BTed/Turnitout-Humanizer. We take the hygiene idea only, written as our
own code (no code or files copied from that repo; it is a Turnitin/AI-detector bypass tool):
- Task 10 extends `apply-desk/applydesk/vendor/docmeta.py` `clean()`: besides the core/app properties it already
  resets, it also removes custom properties (`docProps/custom.xml`), comments, tracked changes and revision ids
  (`w:rsid*`), the document's saved person list (`word/people.xml`), and every invisible character in the text
  (U+200B, U+200C, U+200D, U+2060, U+FEFF, soft hyphen U+00AD) because they break ATS parsing. Author = the
  customer. Test: a .docx with each of these comes out clean and its visible text unchanged.
- Not taken: rewriting text to beat AI detectors ("n-gram shattering") and stripping AI watermarks or content
  credentials. Deepak's standing rule is never to strip marks, and rewriting for detectors can change facts the
  truth check (resume_audit) has passed. CVs keep passing the existing humanize check and truth check instead.

### Task 20: Apply from the cloud, approve from the phone (Deepak, 13 Dec 2026)

Deepak: "make process where you dont need physical pc to apply and also if you need to apply where you take my
approval for captcha or human verification".

- A hosted cloud browser does the applying, so no team PC is needed. Provider: Cloudflare Browser Rendering if its
  live view lets a person click and type inside the session; otherwise a hosted browser with a shareable live view
  (for example Browserbase). The builder checks which one supports human input and quotes the monthly cost to Deepak
  before any paid plan is turned on.
- Flow per Ready-to-apply role (company portals only):
  1. A cloud session opens the job link and fills ordinary fields from the customer's details checklist (Task 16)
     and uploads the tailored CV and cover letter (Task 18 apply pack). It never types a password or a code and
     never presses the final Submit.
  2. Sign-in, account creation, a code, a CAPTCHA or any human check → the session pauses and the role goes to
     Needs a person with the reason. Deepak (or the team member who took it) gets a phone alert: staff task, email,
     and a WhatsApp message to the owner's own number (no codes or passwords in it): "Needs you: <customer> –
     <company>: <reason>. Open: <link>".
  3. The link opens the Apply queue item on the phone with the live session embedded. The person signs in (password
     from the vault reveal), enters the code (Task 14 box) or solves the CAPTCHA themselves inside the live view,
     then taps "Done, continue". Software never solves, skips or outsources a CAPTCHA.
  4. When the form is complete the session stops on the review page and sends "Ready to submit: <customer> –
     <company>". The person checks the filled page in the live view and taps "Approve and submit". Only then does
     the session press Submit, take a screenshot of the confirmation page as proof (Task 18), and mark Applied.
  5. Sessions time out after 15 minutes idle; nothing is kept but the confirmation screenshot.
- LinkedIn Easy Apply and Indeed Apply: same live view, but the person does every click; the session only opens
  the page signed in from the vault.
- Each customer gets a separate browser context (no shared cookies); sessions are closed and wiped after each role.
- Checks: session never submits without an "Approve and submit" by a named person (audited); CAPTCHA markers pause
  the session; WhatsApp/email alerts contain no code or password; one customer's context never opens another's
  vault entry.
- Order: after Task 19, before Tasks 7-12 (Task 8 queue view embeds the live session).
