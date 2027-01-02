# GradHarbour workflows

Step-by-step flows with the route and code names, so a new contributor can find the code for each step. Part of the set [ARCHITECTURE.md](ARCHITECTURE.md), [DATA-MODEL.md](DATA-MODEL.md), [WORKFLOWS.md](WORKFLOWS.md). What a table or column named here holds: [DATA-MAP.md](DATA-MAP.md).

Every step comes from the code or an existing doc. Where the code does not settle a point, the text says "unclear". Status tags: "live" means on `main`; "branch" meant only on `apply-desk-autopilot-design` on 15 December 2026, the day this was written.

Update of 23 December 2026: that branch is merged into `main` (pull requests 46 and 72), so read "branch" as live, also in the task map of (d). `GRADHARBOUR_SUBMISSIONS_ENABLED` is `true` in `wrangler.jsonc` since the founder's written OK of 15 December 2026 (pull request 85). Each send still needs its own gate: an owner's switch and, in the cloud browser, a named person's "Approve and submit".

Contents: (a) enquiry to call, (b) sign-up to checklist, (c) job search to weekly and monthly reports, (d) autopilot, (e) cloud apply, (f) export and deletion, (g) staff access.

## (a) Enquiry or fit check, booking, call

Pages: `dist/fit-check.html` and `fit-check.js`, `dist/book-call.html` and `book-call.js`, `dist/cv-lead.js`. Server: `funnel.mjs`, `funnel-growth.mjs`, `crm-booking.mjs`, `public.mjs`, `mail.mjs`, `crm.mjs`. Docs: `docs/FUNNEL.md`, `docs/BOOKINGS.md`, `docs/CRM.md`.

```mermaid
flowchart TD
  V["Visitor"] --> FC["Fit check, 5 questions: POST /api/fit-check"]
  V --> CV["CV checker in browser, results by email: POST /api/cv-check-lead"]
  V --> MSG["Contact or book form: POST /api/contact, POST /api/book"]
  FC --> LEAD["funnel_leads row, plus a public_enquiries row"]
  CV --> LEAD
  MSG --> ENQ["public_enquiries row"]
  LEAD --> BOOK["Booking page: free times, POST /api/intro-call"]
  BOOK --> CALL["intro_calls row, private link ?manage=..."]
  CALL --> MAILQ{"Company Gmail bridge on?"}
  MAILQ -->|"yes, GRADHARBOUR_BRIDGE_KEY set"| JOBS["crm_jobs queue, crm-bridge.gs sends mail and Calendar event with Meet link"]
  MAILQ -->|"no"| BM["booking_mail queue, booking-mail.gs receipt"]
  JOBS --> OPS["Operations: Messages, Growth, Funnel"]
  BM --> OPS
  OPS --> OUT["Staff marks Showed up or No-show"]
  OUT -->|"becomes a customer"| SU["Workflow (b)"]
```

Steps:

1. A visitor does the fit check (5 questions, or 4 for people who are asked no dates; the result uses their own dates), runs the CV checker (the CV stays in the browser; only the score and fix sentences are sent if they ask for results by email), or sends a contact or book message. Each accepted form calls `limitPublicForm` (`signup_rate_limits`) and needs `GRADHARBOUR_CONTACT_KEY` to be set, otherwise the public forms stay closed. A visitor activity row is added without the form text.
2. The server stores a `funnel_leads` row (fit check or CV check) and a `public_enquiries` row (so it shows under Website messages). Contact and book messages create only a `public_enquiries` row.
3. A booking uses the slot engine in `funnel.mjs` and `crm-booking.mjs`. Default hours are Monday to Friday 10:00 to 18:00 Europe/Dublin, the next 14 weekdays, 2 hours notice, up to 24 a day; an owner changes the hours in Operations > Settings (`crm_settings`). Booked times, breaks, blocked dates and (with the bridge on) busy times in the company calendar (`crm_settings` key `calendar_busy`) are never offered. The result is an `intro_calls` row.
4. The guest gets a private link `/book-call?manage=...`, signed with `GRADHARBOUR_CONTACT_KEY`, to move or cancel until the call starts. Changing that key breaks old links.
5. Mail: with the bridge on, the Worker queues work in `crm_jobs` and `docs/crm-bridge.gs` (every 5 minutes, calls `/api/bridge/*`) sends the confirmation, the 24-hour reminder (for calls booked more than 26 hours ahead), move and cancel emails, and creates the Calendar event with a Meet link. With the bridge off, rows go into `booking_mail` and `docs/booking-mail.gs` (via `/api/booking-mail/*`) sends a short receipt; the team sends the call link by hand.
6. The team works the messages in Operations (`/staff`): reply from the company Gmail (with the bridge on, a reply sent from there is marked Replied by itself), and after each call record Showed up or No-show under Growth > Funnel. Staff routes: `GET /api/staff/contact`, `/api/staff/leads`.
7. If the person becomes a customer, the lead's status becomes `converted`. Converted leads are kept; others are deleted 12 months after the last update (`publicCleanup`).

The nurture and post-call templates in `server/funnel-emails.mjs` become drafts for a team member to approve, only while an owner has switched funnel drafts on (docs/FUNNEL.md). Prices, the founding offer, testimonials and the WhatsApp button are off in `dist/funnel-config.js`.

## (b) Customer sign-up, paid service gate, setup, details checklist

Pages: `dist/login.html`, `dist/dashboard.html`. Server: `account-auth.mjs`, `account-email.mjs`, `common.mjs`, `agents.mjs` (`canonicalUser`), `customer-setup.mjs`, `service-access.mjs`, `application-service.mjs`, `application-admin.mjs`, `cvs.mjs`, `details-checklist.mjs` (branch).

```mermaid
sequenceDiagram
  participant C as Customer
  participant W as Worker
  participant T as Staff
  C->>W: GET /auth/sign-in (Google) or POST /auth/email/create
  W-->>C: session cookie __Host-gh_session
  C->>W: POST /api/account
  W->>W: ensureCandidate, serviceWelcome (candidates, service_mail)
  T->>W: POST /api/staff/candidates/:id/services (owner) records a paid service
  W->>W: customer_services row with dates
  C->>W: POST /api/cv, PUT /api/me/details (part by part)
  W->>W: candidate_cvs, onboarding_drafts, application_permissions, candidate_profiles
  C->>W: GET /api/me/details, POST .../tick
  T->>W: GET /api/staff/candidates/:id/details-checklist, POST .../ask
  W-->>C: one email and one dashboard notice listing open items
```

Steps:

1. Sign-in. Google: `/auth/sign-in` starts OIDC (state, PKCE, nonce in `account_login_attempts`), `/auth/google/callback` verifies the ID token and sets `__Host-gh_session` (12 hours; `account_sessions` stores a hash). Email: `/auth/email/create` sends a 6-digit code (10 minutes, 5 tries) by Resend, with the login-mail Apps Script as fallback; `/auth/email/finish` completes; `/auth/email/sign-in` and `/auth/email/reset` handle later sign-ins and resets.
2. `POST /api/account` creates the `candidates` row (`ensureCandidate`) and queues the welcome mail. `canonicalUser` maps any sign-in to the existing `candidates.id` with the same email, so a customer the team created earlier gets the same record.
3. The team can create or open a customer by email: `POST /api/staff/customers` (`customer-setup.mjs`, needs `ops`). It can also save the application form, upload the CV, and turn the service on, pause it or stop it for the customer. Each step writes the customer's own rows and a `customer_setups` log row, and the customer gets an email saying the team did it, on which day and with the details they gave us, and how to pause or stop it. Paid services stay owner-only.
4. Paid service gate. An owner records the purchase and dates (`customer_services`; `POST /api/staff/candidates/:id/services` to grant, `PATCH` and `DELETE .../services/:grantId` to change or remove, `GET /api/staff/service-access` for the overview; changes need `service-access`). The customer sees it on their Overview, under Your services. Access runs to the end of the expiry date (Irish calendar dates). Removal keeps the row with who and when. Agents are gated by the same table: `/api/agent/roster` lists only people with a live paid service, and for each person only the services in the list `AGENT_ANY_SERVICE` (`agents.mjs`). The service catalogue is in `service-access.mjs` (`serviceAccessList`). Which services cover which stage is not summarised here: read those two places.
5. Details. The customer uploads a PDF CV (`POST /api/cv`, up to 5 MB, stored in R2 `candidate-cvs/<cvId>`) and fills in Details, part by part (`PUT /api/me/details`). The answers wait in `onboarding_drafts` until everything needed is there; after that they are in `application_permissions`, with a revision history in `application_permission_events`. There is no approval to give (Deepak, 23 Dec 2026): the save, or the CV, that completes the details turns the service on, whether the customer or the team did it. A later save keeps the mode it is in. `PUT /api/application-service` pauses it (`{mode:'paused'}`), stops it (`{mode:'withdrawn'}`) or starts it again (`{mode:'active', resume:true}`). A new CV is used at once. Each save copies the name, the places, the pay, the level and the right to work to `candidate_profiles` and `candidate_search_preferences`, which the lists, the emails and the agents read.
6. Eligibility. Before any staff action in the Apply queue the server runs `applydeskEligible` (Task 17, live). It blocks the action, with an exact text, when: ApplyJet is paused for the customer, the service has ended, Application Support is not turned on yet, the customer's applications are paused, Application Support is stopped for the customer, the right-to-work date (`profile_json.visaExpiry`) is past, or the customer asked for deletion. Agents and the system are not gated by this function.
7. Details checklist: `GET /api/me/details` has, beside the answers, the list of what we need from the customer (contact, right to work, job wanted, experience and education, more answers, CV, job email), each item `done`, `missing` or `out-of-date`. An answer that the team or another form already has counts, so nobody is asked twice. The customer ticks the few things that are no answer (`POST /api/me/details/tick`). Staff read the same list (`GET /api/staff/candidates/:id/details-checklist`), tick team-side items (for example "Job email added to LinkedIn" after a test) and ask the customer for open items with one email and one notice, at most once a day (`POST .../ask`). Ticks are `automation_state` rows, audited.

## (c) Job search to weekly and monthly reports

Actors: ApplyJet (`applyjet/`), the Worker, the customer, the team. Server: `agents.mjs`, `candidates.mjs`, `applydesk-autopilot.mjs`, `staff.mjs`, `tracking.mjs`, `job-updates.mjs`, `customer-links.mjs`. Docs: `docs/AGENT-LINK.md`.

```mermaid
flowchart TD
  R["GET /api/agent/roster"] --> L["POST /api/agent/leases, stage find"]
  L --> F["ApplyJet finds roles, screen against eligibility and 90-day employer rule"]
  F --> M["POST /api/agent/sync, kind match"]
  M --> Q1["applydesk_queue: ready-to-decide, or closed if duplicate"]
  H["Team member adds a role: POST /api/staff/matches"] --> Q3["applydesk_queue: ready-to-decide, with a note if it looks like a duplicate"]
  Q1 --> T["ApplyJet writes and checks the CV; PUT /api/agent/cv; sync deliverable"]
  Q3 --> T
  T --> D{"Our team decides: POST /api/staff/apply-queue/:matchId/decide"}
  D -->|"approve"| Q2["ready-to-apply, or needs-person if the row has a reason"]
  D -->|"decline, with a reason"| X["closed"]
  Q2 --> A["Apply: by hand (this workflow) or cloud (workflow e)"]
  A --> P["Move to applied with proof: confirmation number or screen seen"]
  P --> TR["Track replies: mail tick, application_updates, status events"]
  TR --> W["Follow-up task on the follow-up date, weekly and monthly reports"]
```

Steps and code (`node scripts/apply-path.mjs` walks the whole way with made-up people, see [QA_TEST_PLAN.md](../QA_TEST_PLAN.md)):

1. Roster. The agent calls `GET /api/agent/roster` with its `gha_` key. It gets the people with a live paid service, each with their services and the day each ends, whether the autopilot switch is on, whether the team may decide, the daily cap, and how many CVs were built today, plus the current leases and the `parallel` setting. The agent reads one person with `GET /api/agent/people/:id` (header `X-Candidate-Email` must match) and the base CV with `GET /api/agent/people/:id/cv`.
2. Lease. `POST /api/agent/leases` takes a lease per customer and stage (`find`, `tailor`, `apply`, `track`; 60 to 3600 seconds) so two workers never work the same customer. `POST /api/agent/leases/release` frees it. Table `agent_leases`.
3. Find and screen. `applyjet/tools/find_jobs.py` finds roles and ApplyJet screens them (right to work, sponsorship, a duplicate at the same employer within 90 days). Roles also come from Scrape Studio, which runs inside the Worker (`studio-run.mjs`) and reads employers' own job lists when the team asks (table `job_finds`), the 5-minute check suggests those that suit a customer (`jobsFillTick`, table `job_fits`), a teammate finds them with the job search in Operations > Jobs found (`job-list.mjs`) and adds them (with the setting "Jobs found" on Add, off from the start, the best ones go on the list by themselves), and an agent can read the same list with `GET /api/agent/jobs` ([SCRAPE-STUDIO.md](SCRAPE-STUDIO.md)).
4. Sync a match. `POST /api/agent/sync` (schema `gradharbour.applydesk.push.v2`, 1 to 50 records, each with a 32-hex idempotency key kept in `agent_records` or `agent_records_extra`). Record kinds: `match`, `application` (with `past:true` for history), `status`, `email`, `close`, `deliverable`. A `match` creates a `matches` row and an `applydesk_queue` row in state `ready-to-decide` (state `closed` when it duplicates an employer in the last 90 days). A match synced while the customer's autopilot is off has no row yet, so starting or resuming the autopilot (`PUT /api/staff/candidates/:id/autopilot`, action `start`) queues every pending, open match without an application or row (up to 300 at a time, in three database calls), with the same 90-day duplicate rule. A role a team member adds by hand (`POST /api/staff/matches`) gets its row in the same batch whether or not the autopilot runs. It is always `ready-to-decide`, because a person chose it: when it looks like a duplicate, the row's note and the answer's `queue: {state, note}` say "Looks like a duplicate: ...". Start does the same for such a role, which it knows by its activity "Match added"; only an agent's role is closed as a duplicate. A role of the older engine (`application-jobs.mjs`, off unless `GRADHARBOUR_OLD_ENGINE` is `on`) gets no row on purpose: that engine sends its roles without the team's decision, so a row would let a person apply a second time.
5. Tailored CV and ATS score. ApplyJet writes the CV from confirmed facts only and checks it (`applyjet/gradharbour/truth.py`; the pass marks are in `applyjet/gradharbour/rules/CV-RULES.md`). `PUT /api/agent/cv` uploads the PDF (`application_cv_versions`, file `candidate-cvs/<cvId>` in R2; the keyword match is in `ats_score` and `ats_missing_json`; `customer-services.mjs` scores it with the same whole-phrase rule as the CV checker). Right after it, the tool sends the Word copy of the same CV with `POST /api/agent/cv/<cvId>/docx` (file `candidate-cv-docx/<cvId>`, the `docx_*` columns from migration `0035`): application forms get the Word CV, not the PDF (founder rule, 15 Dec 2026).
6. Run summary. At the end of a customer's run the agent posts `POST /api/agent/runs` (found, dropped, built, average ATS, errors) into `applydesk_runs`. Counts and short reasons only.
7. The customer does not decide roles. Their page (`GET /api/progress`) has a role from the moment the team works on it ("Being prepared"); roles that nobody chose stay with the team. The customer can stop one role before it is sent (`POST /api/me/applications/stop`), which closes its queue row in the same batch. A page that was open before 24 Dec 2026 may still send `POST /api/matches/:id/decision`: it takes `withdraw` and refuses approve or decline with 409 "Our team decides on roles for you." Decisions are in `match_decision_events`.
8. Team decision. Any staff member with `ops` can approve or decline a role in Ready to decide with `POST /api/staff/apply-queue/:matchId/decide` (`decision` `approve` or `decline`; a decline needs `reason`: `level`, `field`, `location`, `employer`, `pay`, `permission`, `language` or `other`, kept on the match as `decline_reason` and sent to the cloud run, which ranks similar roles lower; audit item 56). No per-customer consent, no customer confirmation and no owner switch is needed; the eligibility rules (live paid service, active permission, right to work not expired, not paused, no deletion request) still apply. In the same batch the queue row moves: declined gives `closed`; approved gives `ready-to-apply`, or `needs-person` when the row already carries a reason. `ready-to-decide` is left only by this route, or by closing a role nobody can approve any more (step 9). Final submit still needs a named staff person.
   In one step: `decide` with `take: true` ("Approve and take") approves and takes the role, only when its posting was seen open in the last 24 hours. An approve is refused for a CV under 85 on ATS Hound, or under the lower score that an owner gave this customer (`applydeskRequireScore`), and so is the start of its form. When the form begins by itself on a computer of the team ([APPLYJET-WINDOW.md](APPLYJET-WINDOW.md#filling-in-forms)), nobody takes the role: `fills` on the item says `on`, or `off` while no computer is there. `POST /api/staff/apply-queue/decline` `{roles, reason}` declines up to 100 roles with one reason; a role that somebody else holds, or whose customer nobody may act for, stays and is named with its why. Approving stays one role at a time.
9. Apply (by hand). Queue states and moves (`QUEUE_MOVES`):

| From | Can move to |
| --- | --- |
| `ready-to-decide` | `closed`, only when nobody can approve the role any more (see below); otherwise only the decide route of step 8 |
| `ready-to-apply` | `needs-person`, `applied`, `closed` |
| `needs-person` | `waiting-customer`, `applied`, `closed` |
| `waiting-customer` | `needs-person`, `closed` |
| `applied` | `reply`, `closed` |
| `reply` | `closed` |
| `closed` | none |

   Nobody can approve a role any more when its customer cannot be applied for now (step 6), the customer stopped it, the team declined it or its job closed. Saying no sends nothing, so an owner, or the staff member who holds the role, can still move it to `closed`, from `ready-to-decide` too. A role that was stopped or declined, or whose job closed, takes no other step but that one. For a customer who cannot be applied for now they can also decline it there (`mayClearBlocked`), and the holder can still record `applied`, because the application may already be sent; the activity log says each of these was done after the block. A customer who asked for deletion is hidden from the queue, and nobody can move their roles.

   A job that is gone: `POST /api/staff/apply-queue/:matchId/gone` closes a role that is still to do as the employer's doing (`matches.closed_at` and `closed_reason`; `decision` stays as it is), closes the queue row and finishes its task. It needs no take, because nothing is sent; a role somebody else holds is refused. Agents do the same with a `close` record. An item has `advertClosedAt` when Scrape Studio saw its advert closed (`job_finds`, matched by `agentUrlKey`) after the last open-check, and `jobUrl` while it is still to do.

   A staff member takes a role (`POST /api/staff/apply-queue/:matchId/take`, a take lasts 2 hours, one holder at a time; `release` gives it back). The take needs an open-check ("the team saw the posting still open", valid 24 hours: `POST .../open`), except for a role in `applied` or `reply`. A role that was declined or that the customer stopped cannot be taken, opened or submitted. The team closing a role that was not applied for also declines it (`decision` `declined`, `closed_at` and `withdrawn_at` stay empty). A new tailored CV for an approved role takes the approval back and returns the row to `ready-to-decide`. The list (`GET /api/staff/apply-queue`) holds up to 500 roles, open work first; `?state=` reads one state. The holder reads the apply pack (`GET .../pack`, which renews the take): job link, tailored CV, answers from the details checklist. The person applies on the employer's own site. Every move needs the live take (owners and agents are exempt) and passes `applydeskEligible`.
10. Needs a person. A role that needs a CAPTCHA, a sign-in, a new account, a one-time code or has an unreadable page moves to `needs-person` with a reason (`captcha`, `sign-in`, `account`, `code`, `unreadable`). One staff task goes to the lead of the customer, else to the owner of the queue (the emails are one digest an hour); it is marked done when the role leaves `needs-person`, and coming back makes a new one. Reminders: see step 15. `askCustomer` (only to `waiting-customer`) emails the customer and adds a dashboard notice; after 72 hours the role returns to the team. A customer is never asked for a log-in code (Deepak, 23 Dec 2026) and cannot solve a CAPTCHA for us: a role with reason `code` or `captcha` cannot move to `waiting-customer` (409, `NEVER_ASK_CUSTOMER`). For a CAPTCHA a team member opens the portal and does it by hand. For a code, the team member who holds the role reads the code with "Get log-in code" on the row (`POST /api/staff/apply-queue/:matchId/code`): it comes from the customer's connected job mailbox (mail of the last 30 minutes from the portal or a known application system), is shown once on screen and is stored nowhere. Without a connected job mailbox, or when the code went to the customer's phone, close the role. Software never types a password or code and never solves a CAPTCHA.
11. Proof. Moving to `applied` needs proof: a confirmation number (`{confirmation}`) or `{screenSeen:true}` (the mail tick then looks for the portal's email). The `applications` row and `application_status_events` are written. Staff can also record an application directly with `POST /api/staff/applications` and update it with `PATCH /api/staff/applications/:id`; the queue row follows: `applied` with the application, `reply` with an interview, an offer or a rejection, and back to `applied` when such a status is corrected to submitted and no employer reply was recorded.
12. Tracking replies. A mail tick at least every 60 minutes per connected mailbox, and in every second run of the 5-minute check the one that waited longest (within the subrequest budget; `applydesk-autopilot.mjs`), reads the customer's job mailbox (`job_mailboxes`, Google OAuth, read only, connected by a button in an email, `docs/JOB-MAILBOX.md`), at most three whole emails a run for all mailboxes together. `mail-rules.mjs` says what an email means, by ApplyJet's own rules, and `employer-mail.mjs` does what follows, once: a receipt proves the application, an invitation makes it an interview with its day, a test, an offer and a request each make a task, a clear no closes the role. It acts only when Google proved the sender, the sender is the employer or a known application system, one application fits and the words are clear. Everything else changes nothing and waits for the person who has the customer: one task, "Read this email: what does it say?", and one press for each answer in Messages > Job inbox, which has every email about an application and fetches the whole one from Gmail when somebody opens it. "This was wrong" takes any answer back, the customer's page too, and the same email never acts by itself again. Each email is one row of `employer_mails` with the sentences that decided. An `applied` role whose application is still `submitted` gets a follow-up task when the employer was silent for the customer's number of days, counted from their last word (`applydesk-follow:<applicationId>`, once for one silence); one with an interview, a test, an offer or a no is not chased, nor one with an email that waits for a person; the shared work shows such an application once, as the follow-up when it has a day for it (`team-work.mjs`). Agents can also post `status` and `email` records through `/api/agent/sync`. The customer's timeline reads `tracking.mjs`.
13. Reports. Every Monday the 08:00 UTC cron makes the weekly reports (`customerScheduled`), and from 09:00 UTC on the 1st the hourly cron makes the monthly ones (`customerMonthlyRun`): rows in `service_mail`, 20 customers a run, the rest an hour later (`customer-reports.mjs`). Each one is in the customer's dashboard at once and is emailed. They count database records, so an application that ApplyJet sent is in them like any other. An hourly digest of roles that need a person goes to the owner. A watchdog flags a customer whose agent runs keep failing (marker `applydesk-run-fail:<candidateId>`; the HANDOFF describes it as a 6-hour check).
14. Customer stop. The customer can stop one role (`POST /api/me/applications/stop`) while it is still stoppable. It does the same as step 7: the match gets `decision` `declined` and `withdrawn_at`, the queue row closes with the note "The customer stopped this application", and an open needs-a-person task is done.
15. Time limits (`applydeskReminders`, on the 5-minute tick). `ready-to-decide`, `ready-to-apply` and `needs-person`: one email to the owner of the queue for all of them (`applydeskTeamReminder`), every `team.remindHours` hours (4 as standard) in the support hours, not on a public holiday, and without the customers the team may not act for. `waiting-customer`: the customer once after 24 hours, not while their service is paused, stopped or over, and the role goes back to `needs-person` after 72. A role that is over (stopped, declined or its job closed) gets none of these and is not in the hourly digest, also when its row is still open from before 23 December 2026.

Status: every step is live. For real employer submissions see the update at the top.

## (d) ApplyJet autopilot: roster, prepare, agents, sync, queue

The autopilot is a scheduled run that does steps 1 to 6 of workflow (c) for many customers in parallel, then stops at every step that needs a person. Design: `docs/superpowers/specs/2026-12-13-apply-desk-autopilot-design.md`. What the agent does now: `applyjet/gradharbour/rules/RUN.md`.

```mermaid
flowchart TD
  CRON["Claude Code cloud routine or a team computer, every hour"] --> ROSTER["ApplyJet start: GET /api/agent/roster"]
  ROSTER --> AG["for each customer and role: find, screen, write the CV, check it"]
  AG --> SYNC["PUT /api/agent/cv, POST /api/agent/sync, POST /api/agent/runs"]
  SYNC --> QUEUE["applydesk_queue: ready-to-decide"]
  QUEUE --> PEOPLE["Team decides, then workflow (c) step 9"]
  AG --> CLEAN["finish: give the customers back, in the cloud delete their files"]
```

Control:

| Control | Where | Default |
| --- | --- | --- |
| Per-customer Start and Pause | The customer's window and the **More** menu of their card: `PUT /api/staff/candidates/:id/autopilot` with `action` `start`, `pause`, `cap` and the row `version` (stale versions are refused). Start opens a window first: who, which computer (`computer`), how many (`dailyCap`), and what is missing; it also asks for the first run at once. A pause until a day is set in Control and ends with any start or plain pause here (docs/OPERATIONS.md) | Off. `start` needs a CV, Application Support turned on, a live paid service that covers applying, and target roles and locations. |
| Daily cap | `applydesk_autopilot.daily_cap` | 12 (range 1 to 20). At most 5 job-board applications a day inside that cap. |
| Global settings | `GET` or `PUT /api/staff/applydesk/settings` (read `ops`, write owner), one JSON row in `crm_settings` key `applydesk`: `owner`, `accountAccessLive`, `parallel`, `cloudLive`, `cloudCodes`, `ownerWhatsapp`, and `windowFor` and `gptFor`, which only the next two rows change | All off or null; `parallel` 4 |
| Real forms in the ApplyJet window | `PUT /api/staff/applydesk/window` `{ customer, on }` (owner), in the settings of one customer in Control | Nobody |
| Confirmed facts may also go to OpenAI | `PUT /api/staff/applydesk/gpt` `{ customer, on }` (owner), in the app on the owner's computer | Nobody |
| Worker isolation | Each customer: own temp folder, own lease, own run summary row. A worker never opens another customer's folder. | |

Task map (plan order is 1 to 6, 17, 13, 14, 15, 16, 18, 19, 20, then 7 to 12). Status is from the HANDOFF (13 December) and the branch on 15 December 2026; everything marked "Branch" is on `main` now.

| Task | What | Status |
| --- | --- | --- |
| 1 | `applydesk_autopilot` table, state, Start and Pause API | Live |
| 2 | Agent link: roster, base CV, run summary | Live |
| 3 | Team approval (the team always decides roles) | Live |
| 4 | Apply queue API | Live |
| 5 | Notifications (task, email, dashboard) | Live |
| 6 | Email tracking and follow-up | Live |
| 17 | Eligibility gate | Live |
| 13 | Portal vault (`applydesk-vault.mjs`, `/api/staff/candidates/:id/portal-accounts` and `…/vault`), and what the ApplyJet window gets of it (`window-login.mjs`): [PASSWORDS.md](PASSWORDS.md) | Live. Needs `GRADHARBOUR_PORTAL_VAULT_KEY` set by the founder. |
| 14 | Log-in codes from the customer's connected job mailbox (the dashboard code box was removed on 23 Dec 2026) | Live |
| 15 | `support@` inbox (`support-inbox.mjs`, migration `0033`) | Branch, built and reviewed |
| 16 | Application answers and details checklist | Branch, built and reviewed |
| 18 | Apply pack, proof, no duplicates | Branch, built and reviewed |
| 19 | Health, digests, honest numbers | Branch, built and reviewed |
| 20 | Cloud apply with phone approval (`applydesk-cloud.mjs`, migration `0034`) | Branch, built and reviewed |
| 7 | Customers tab control | Branch, built and reviewed |
| 8 | Apply queue view in Operations (`dist/staff-apply-queue.js`) | Branch, built and reviewed. Issue #63 (cloud controls in the queue) is fixed on the branch |
| 11 | Public wording draft | In Akshay's PR #61, waiting for the founder's written OK |
| 12 | Docs and full verification | Done on the branch |

The branch was merged on 15 December 2026 (pull request 72). The cloud browser (83), the Connections card (81) and small corrections (86 to 89) followed that day and the next.

Job boards (LinkedIn Easy Apply, Indeed Apply, Glassdoor): no software applies. The role gets route `job-board`. A team member applies by hand in the customer's own account, with the login from Connections. No account-access consent is asked for or checked (founder decisions of 15 and 23 Dec 2026); `accountAccessLive` only shows the LinkedIn and Indeed steps on the details checklist. `applyjet/gradharbour/rules/PLAYBOOK.md` says the same: the team signs in by hand with the audited vault reveal; software never types passwords or codes and never auto-applies.

Stop rules for agents (from `applyjet/gradharbour/rules/RUN.md`): never approve a role or a CV; never submit; never apply through one-click apply; never solve or skip a CAPTCHA; never type a password or code; never sign in or create an account; every customer is given back at the end, also after an error; if one customer fails, record it and carry on with the others; the final report has counts and short reasons only, with no name, email, phone, CV text or key.

To run it locally with fictional customers, follow `docs/superpowers/TESTING-GUIDE-apply-desk.md`. Tests: those of `applyjet/`, `node server/check-applydesk-autopilot.mjs`; the queue page runs without a browser in `node server/check-applydesk-queue-page.mjs`.

## (e) Cloud apply with phone approval and the human-handoff rules

Status: on `main`, off until an owner turns on `cloudLive` (Task 20, migration `0034`, `server/applydesk-cloud.mjs`). The browser is Cloudflare Browser Run (`server/applydesk-browser.mjs`, the `BROWSER` binding in `wrangler.jsonc`); without that binding `start` answers 503 "The cloud browser is not connected yet." Doc: `docs/APPLYDESK-CLOUD.md`.

```mermaid
stateDiagram-v2
  [*] --> opening: POST cloud/start
  opening --> running
  opening --> failed: could not open
  running --> paused: sign-in, account, code or CAPTCHA seen
  running --> manual: job-board route, person does every click
  paused --> running: person finishes in live view, Done continue
  running --> review: form filled, CV uploaded
  review --> submitting: Approve and submit, holder or owner
  submitting --> done: proof screenshot saved
  review --> paused: submit blocked
  submitting --> failed: submit failed
  done --> closed
  failed --> closed
  review --> closed: close
  paused --> closed: close or 2 hours idle (15 minutes while software has it)
```

Routes (staff, need `ops`; the handler also checks that the caller holds the role or is an owner):

| Route | What it does |
| --- | --- |
| `GET`, `POST /api/staff/apply-queue/questions` | What forms ask and no saved answer says, by customer; the answers of one customer, and which forms go on (`server/form-questions.mjs`) |
| `GET /api/agent/orders/:id`, `POST .../answer`, `POST .../go-on` | A computer of the team reads the open questions of a form, answers with proofs, and lets the form go on (`server/form-ai.mjs`) |
| `GET`, `PUT /api/staff/candidates/:id/form-answers` | The answers used again on later forms: read, change, take out of use |
| `POST /api/staff/apply-queue/:matchId/cloud/start` | The holder, or an owner, opens a session on a `ready-to-apply` role |
| `GET /api/staff/apply-queue/:matchId/cloud` | Session state and the live-view link (the link is not stored) |
| `POST .../cloud/continue` | "Done, continue": the person finished the step in the live view |
| `POST .../cloud/approve` | "Approve and submit": only a session on the review page; audited by name |
| `POST .../cloud/close` | Close the session and wipe it |

Rules:

1. A hosted browser session opens the job link, fills ordinary fields from the details checklist, uploads the tailored CV and stops. The CV is the Word (.docx) copy when the version has one of up to 700 KB (founder rule, 15 Dec 2026: forms get the Word CV), else the PDF. It never types a password or a code into a company portal and never presses the final Submit.
2. A sign-in, a new account, a one-time code or a CAPTCHA in front of the form pauses the session. A human check at the end of a form comes last: the form is filled in, then the session pauses for it. The checks run in this order: CAPTCHA, code, new account, sign-in (`BROWSER_CHECKS` in `server/applydesk-browser.mjs`). A wrong guess only pauses a session, which is the safe side. The role moves to `needs-person` with the reason.
3. The owner (or the person who took the role) gets a staff task, an email, and a WhatsApp message to the owner's own number (`ownerWhatsapp`). The alert names the reason only, never a code or a password. Software never solves, skips or outsources a CAPTCHA.
4. For LinkedIn Easy Apply, Indeed Apply and Glassdoor (route `job-board`, decided on the server from the role's link by `applydeskIsBoard`) the code (`applydeskCloudDrive`) opens the page and pauses with reason `sign-in`. The person reveals the customer's own password with the audited vault reveal and signs in inside the live view, then taps Done, continue; the session goes to `manual` and the person does every click. Software never types a password (ruling of 15 Dec 2026).
5. "Approve and submit" is done by the named holder or an owner, from a phone through the live view. It rechecks `cloudLive` and `GRADHARBOUR_SUBMISSIONS_ENABLED`. While submissions are off it answers 409.
6. Each session has its own browser context (no shared cookies). A session is closed and wiped after each role and after 15 minutes idle while software has it, or 2 hours idle while a person has it (`applydeskCloudSweep`, on the 5-minute tick). Only the confirmation screenshot is kept, in R2 `applydesk-proof/<candidateId>/<matchId>-<sessionId>.jpg` (`.png` from older sessions).
7. The provider is Cloudflare Browser Run, with its own live view. Another one can be given as `env.APPLYDESK_BROWSER`, as the checks do, when it has the methods `open`, `look`, `fill`, `liveView`, `submit` and `close`. Limits and cost: `docs/APPLYDESK-CLOUD.md`.

Human-handoff rules in one table (from `applyjet/gradharbour/rules/RUN.md`, `applydesk-autopilot.mjs`, `applydesk-cloud.mjs`):

| Situation | Who acts | What software does |
| --- | --- | --- |
| CAPTCHA or human check | A team member | Stops and flags `captcha` |
| Sign-in needed on a company portal | A team member (vault entry may be revealed, audited) | The cloud browser stops and flags `sign-in`. The window on a computer signs in by itself where an owner switched it on ([PASSWORDS.md](PASSWORDS.md)), else it waits for a person |
| Sign-in on LinkedIn, Indeed or Glassdoor (cloud) | A person reveals the vault password (audited) and signs in in the live view | Pauses with `sign-in`; never types a password |
| New account needed | A team member | The cloud browser stops and flags `account`. The window on a computer makes it where an owner switched it on, else it waits for a person |
| One-time code | A team member reads it from the customer's connected job mailbox and enters it; the customer is never asked | Stops and flags `code`; never stores the code |
| Page cannot be read | A team member | Flags `unreadable` |
| LinkedIn Easy Apply, Indeed Apply or Glassdoor | A team member, by hand | Opens the page only |
| Final Submit | The named holder or an owner ("Approve and submit") | Never presses it unaided |

The ApplyJet window on a computer of the team goes one step further: on career pages it signs in, makes an account and types the emailed code by itself, for a customer for whom an owner switched that on ([APPLYJET-WINDOW.md](APPLYJET-WINDOW.md#log-ins-and-new-accounts)). A CAPTCHA, the job boards and Submit are a person's there, too.

## (f) Account data export and deletion

Code: `server/application-admin.mjs` (`servicePrivateRoute`, `serviceApproveDeletion`, `serviceRemoveFiles`), `server/accounts.mjs` (accounts that never had a service), `server/worker.mjs`. What goes and what stays: [DATA-MODEL.md](DATA-MODEL.md), section 3. [DATA-MAP.md](DATA-MAP.md) says it at each table ("Kept").

```mermaid
sequenceDiagram
  participant C as Customer
  participant W as Worker
  participant O as Owner
  C->>W: GET /api/application-service/export
  W-->>C: GradHarbour-account.json, no secrets
  C->>W: POST /api/application-service/deletion {confirm:true}
  W->>W: mode withdrawn, row in service_deletion_requests, 202
  O->>W: POST /api/staff/application-service/deletion {candidateId}
  W->>W: 409 if a role is checking or the run lease is held
  W->>W: revoke Google mailbox grant, delete proof screenshots in R2
  W->>W: one batch deletes rows, queues CV files in service_file_deletions
  W->>W: delete CV objects from R2
  W-->>O: removed true, pendingFiles
```

Steps:

1. Export. `GET /api/application-service/export` returns the customer's own data as `GradHarbour-account.json` (`cache-control: private, no-store`). It leaves out the password hash, session and mailbox tokens and staff-only notes. The file has no setting of the tool and no draft; the scores that were in it before are in it. Website forms are matched on the account email. WhatsApp messages are not in it, because a number alone does not say whose chat it is ([OPERATIONS.md](OPERATIONS.md)).
2. Request of a customer, which is anybody who has or had a service. `POST /api/application-service/deletion` with `{confirm:true}` withdraws the service (`application_permissions.mode='withdrawn'`, revision up, event logged) and adds the customer to `service_deletion_requests`. Nothing is deleted yet. While a request is open, engine and autopilot actions for that customer are blocked (`BLOCK_DELETING`).
3. Approval. Only an owner can complete it: `POST /api/staff/application-service/deletion` with `{candidateId}` (need `service-control`, handler also checks `isOwner`). It answers 404 if there is no request and 409 while a role is `checking` or the run lease is held, while a call of theirs is still to come, and for at most two hours while a cancelled call is still being taken out of the calendar (`forgetCalls`).
4. Cleanup order: revoke the Google mailbox grant (failure does not stop it); delete cloud proof screenshots from R2 (a failure stops with 502 and keeps the rows); one batch deletes Contacts rows and adds a hashed email to `crm_suppressions`, deletes sign-in rows, the per-customer `automation_state` keys, applications, matches and every other per-customer row, anonymises `staff_activity`, queues the CV files in `service_file_deletions`, then deletes `candidates`; finally the CV files are removed from R2.
5. Retry. If a file removal fails, the object stays in `service_file_deletions`. `POST` with `{retryFiles:true}` retries: the owner's button "Retry file removal" in Operations > Control > Older engine, shown while files wait. `POST /api/staff/cv-cleanup` retries replaced-CV cleanup.
6. The same batch removes what the person sent without an account, found by the account's email, the job mailbox they connected, the addresses the team merged into it in Contacts and the phone numbers they gave: website messages, fit checks, calls, mail to support@, email drafts and queued emails to them, their WhatsApp chat, a log-in with another of these addresses and an entry in Hiring contacts (`forgetElsewhere`). What the team wrote stays, because it is the team's work: tasks with their checklists and comments, projects, deals and notes in Contacts. The contact email is removed, and the person's email and names are replaced by "a deleted customer" (`forgetTexts` in `server/forget.mjs`; the rules are in [DATA-MODEL.md](DATA-MODEL.md), section 3).
7. What may be somebody else's stays: an address with an account of its own or that stands in Contacts for another customer, drafts and emails filed under another customer, a WhatsApp chat whose number somebody else gave too, the inbox of a company in Hiring contacts (without a name), a list saved in Contacts, and a name in a text that is not about this person. So does a teammate's log-in with what they did for others, and an employer's address on the do-not-contact list. The answer says so (`{removed, pendingFiles, stays, textsLeft}`, `stays` as in [DATA-MODEL.md](DATA-MODEL.md), section 3), and the page tells the owner.

8. Accounts that never had a service have a day of their own. The same request gives such an account a row with that day, `goes_on`, 28 days later (`accountLeaves`), and an email. Nothing is withdrawn, so `{keep:true}` brings everything back. An owner gives an account a day on the Database page (`POST /api/staff/data/delete`); they get an email about it ten minutes later, and opening the dashboard keeps the account (`accountUsed`). `{leave:true}` deletes nothing: the account is churned until they log in again. On its day `accountsTurn` runs steps 4 to 6 for it. The whole of it: [DATABASE-PAGE.md](DATABASE-PAGE.md), "Accounts without a service".

## (g) Staff access changes

Code: `server/staff.mjs` (`ROLE_CAN`, `staffNeed`, `operationsRole`, `listStaffAccess`, `updateStaffAccess`), `dist/staff-access.js`. Test: `server/check-staff-roles.mjs`.

```mermaid
flowchart TD
  OW["Owner opens Operations, Team access"] --> PUT["PUT /api/staff/access {email, role, enabled}"]
  PUT --> CHK{"Valid email, role admin or bookings, not an owner or retired operator"}
  CHK -->|"no"| E422["422 Access for this account is managed through the site settings"]
  CHK -->|"yes"| UP["Upsert booking_access, one staff_activity row only if access really changed"]
  UP --> NEXT["Next request by that person: operationsRole reads the row again, no sign-out needed"]
```

Steps:

1. The owner list lives outside the database: `GRADHARBOUR_OWNER_EMAIL` (one or more emails, comma separated). Owners are changed in the Worker settings by someone with Cloudflare access, not in Operations.
2. The access Admin, Applications and Bookings are rows in `booking_access`. `GET /api/staff/access` lists them; `PUT /api/staff/access` with `{email, role, enabled}` grants, changes or removes. Both need the `team` permission, so owners only. Role is `admin`, `applications` or `bookings` (default `bookings`). `was`, the access the screen showed, makes the answer 409 when another owner changed it meanwhile. `enabled` must be a boolean. Removing access sets `enabled=0` and keeps the row and the old role.
3. The route refuses (422) the caller's own email, any owner email and any retired operator. A write that changes nothing writes no audit row.
4. The role is read from the database on every staff request, so a change takes effect on the next request.
5. Legacy: an address in `HIREBRIDGE_STAFF_EMAILS` gets role `bookings` without a row. Retired operators (`GRADHARBOUR_RETIRED_OPERATOR_EMAILS`) are never owners, and their account is read-only except deleting CVs and stopping an application.
6. Per `AGENTS.md`, any change to access or owners needs a founder's written OK in the PR when it is done through code.
7. Agent keys are separate: `/api/staff/agents` (GET needs `audit`, changes need `team`) creates or revokes `gha_` keys; only the SHA-256 is stored. Revoked keys keep their row.
