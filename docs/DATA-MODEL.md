# GradHarbour data model

How the data hangs together, how to change the database, how the data of a customer leaves, and the list of migrations.

**What every table, column, stored file and key holds stands in [DATA-MAP.md](DATA-MAP.md). Read that first.** This guide says only what the map cannot say. Part of the set [ARCHITECTURE.md](ARCHITECTURE.md), [DATA-MODEL.md](DATA-MODEL.md), [WORKFLOWS.md](WORKFLOWS.md). Where data may live at all: [DATA-STORAGE.md](DATA-STORAGE.md).

## 1. How it hangs together

The main chain, from a customer to what they see:

```mermaid
erDiagram
  candidates ||--o| application_permissions : "form and consent"
  candidates ||--o{ candidate_cvs : uploads
  candidates ||--o{ customer_services : buys
  candidates ||--o| applydesk_autopilot : switch
  candidates ||--o{ job_fits : suits
  job_finds ||--o{ job_fits : suits
  candidates ||--o{ matches : receives
  matches ||--o{ match_decision_events : decided
  matches ||--o{ application_cv_versions : "CV for the role"
  matches ||--o| applydesk_queue : queued
  matches ||--o{ applydesk_cloud_sessions : "filled in by the cloud browser"
  matches ||--o{ role_notes : "notes of the team"
  matches ||--o| applications : becomes
  applications ||--o{ application_status_events : history
  applications ||--o{ application_updates : answers
  applications ||--o{ employer_mails : "emails of the employer"
  candidates ||--o{ support_messages : writes
  support_messages ||--o{ support_replies : answered
  candidates ||--o{ applydesk_portal_accounts : "job-site logins"
  candidates ||--o| customer_vaults : "new accounts on career pages"
  candidates ||--o{ engine_orders : "asked of ApplyJet"
  candidates |o--o{ app_wishes : "said to the app"
  candidates {
    text id PK
    text email UK
  }
  matches {
    text id PK
    text candidate_id FK
    text decision
  }
  applications {
    text id PK
    text match_id FK
    text status
  }
  applydesk_queue {
    text match_id PK
    text candidate_id FK
    text state
  }
```

In short: a customer (`candidates`) fills in a form, uploads a CV and has a service. A role for them is one row of `matches`. It comes from a job that was found, from ApplyJet, or from a teammate. The team approves or declines it; the customer approves nothing and can stop an application. An approved role goes through the Apply queue (`applydesk_queue`) and becomes one row of `applications` when somebody applied. Its status keeps a history (`application_status_events`), and every answer of the employer is a row of `application_updates`. The older application service (`delegated_work` and the tables around it) uses the number of the role as its own number.

### Links

The number of a customer is called `candidate_id`, and the number of a role `match_id`. There are two exceptions: `account_sessions.account_id` is a customer, and `delegated_work.id` is a role. The map names every link, also the ones that only the code knows. Most are declared in the migrations. What the database does when a row goes depends on how its link was declared: the rows that hang on it go too (`ON DELETE CASCADE`), or lose the link (`ON DELETE SET NULL`), or the database refuses as long as they are there. That is why the deletion of a customer (section 3) removes the rows in a fixed order.

### Questions that more than one table could answer

Each has one place in the code that decides. Ask it, and do not work the answer out again somewhere else.

| Question | Where it is decided |
| --- | --- |
| What is the name of a customer? | `CUSTOMER_NAME` in `server/customer-services.mjs`: the profile, else the form, else its draft |
| May the team apply for this customer now? | `applydeskEligibleFor` in `server/applydesk-autopilot.mjs`: a request for deletion, the switch of the customer, a service that runs, the right to work and the switch of the team, in this order |
| Which CV belongs to a role? | `ROLE_CV` in `server/customer-services.mjs`: the CV of the application, and before that the one in review (or the one of the older service) |
| On which day was an application sent? | `SENT_DAY` in `server/customer-services.mjs`: the day that was written down (`submitted_on`), else the day of the record |
| When is the interview? | `server/interviews.mjs`: it reads all messages of the application, and the newest one that names a time counts |
| Who has a piece of work? | `server/team-work.mjs`: the teammate of the record (`assignee_email`), else the one who looks after the customer (`candidates.lead_email`), else the shared list |
| Which settings does ApplyJet work with? | `server/engine-settings.mjs`: the standard value, then the one for everybody (`crm_settings`, key `engine`), then the one of the customer (`engine_settings`) |
| Which services are there, and which are on sale? | `server/services.mjs` |
| How long is something kept? | `RETENTION` in `server/retention.mjs`, `OUTREACH_KEEP` in `server/outreach-keep.mjs`, `server/studio-set.mjs` for jobs that were found, and `publicCleanup` in `server/public.mjs` |

### What the database writes by itself

These are triggers in the migrations. A search for the writer in `server/` does not find them.

| When | The database writes |
| --- | --- |
| The status of an application changes | A line in `application_status_events`. Nothing else writes there |
| A role is approved, declined or withdrawn | A line in `match_decision_events`. Nothing else writes there |
| A note on an application or on a role in the queue is written over | The old note into `role_notes` |
| A role comes into Needs a person | The moment into `applydesk_queue.needs_person_at` |
| An offer is answered, or its application goes | The task `offer-<application>` in `staff_tasks` is done |
| Work is given to a teammate or finished, a customer writes, somebody comments on a task, an interview is set, moved or cancelled | Lines in `staff_notices`, the bell of the teammate |
| A line of the activity log has no number | `staff_activity.tracking_id` |
| A teammate becomes Admin | `booking_access.access` is emptied |

### Finding the code that writes a table

Search `server/*.mjs` for `INTO <table>`, `UPDATE <table>` and `FROM <table>`. Some names are put together in the code, so such a search misses them:

- `agent_records` and `agent_records_extra`: `server/agents.mjs`.
- `writer_rules`, `writer_texts` and their versions: `server/writer-rules.mjs`.
- `assignee_email` and `given_by`: `server/team-work.mjs`.
- `shelf`, `shelf_at` and `shelf_by`: `server/data-page.mjs`, for the tables named in `server/data-kinds.mjs`.
- Most columns of `job_finds`: `JF_COLUMNS` in `server/scrape-studio.mjs`.

## 2. Changing the database

### Rules

1. A migration only adds: tables, columns, indexes, triggers. Nothing is dropped, renamed or rewritten ([AGENTS.md](../AGENTS.md)).
2. A migration that was applied is never edited. A mistake is put right by the next one.
3. Nobody runs SQL on the live database without a founder's written OK. The database is exported before a migration goes live ([HOSTING.md](HOSTING.md)).
4. A new column may be empty, or it has a default. The version of the site that is live while the migration runs does not know the column, and neither does an older one after going back ([RELEASE.md](RELEASE.md)). Both have to keep working.
5. A list of codes in a `CHECK` is closed for good. SQLite can change it only by building the table again, and rule 1 forbids that. So `agent_records_extra` stands beside `agent_records`, `writer_texts` beside `writer_rules`, and `mail_held_counts` beside `crm_daily_counts`. Write such a list only when it cannot grow. Otherwise let the code look at the value.

### Steps

1. Write `drizzle/<next number>_<name>.sql`. Say above the statements what they are for, and put `--> statement-breakpoint` between them. Add the name at the end of `drizzle/meta/_journal.json`: the tests run the migrations in that order.
2. Say in `docs/data-map.json` what each new table and column holds, then run `node scripts/data-map.mjs`. `server/check-data-map.mjs` fails until this is done, and names what is missing.
3. Can it hold a customer, a role, an application or an address? Then it goes with the customer (section 3): `serviceDeleteAccount` in `server/application-admin.mjs`, or `forgetElsewhere` in `server/forget.mjs` for what is found by an address. Think about their copy too. `server/check-application-service.mjs` fails until the table has a row there and the deletion clears it.
4. Is it kept for some time only? Add the period to `server/retention.mjs`. When it is about people, both pages about privacy say the period too (`dist/privacy.html`, `dist/data-privacy.html`).
5. The nightly copy takes every table. One that lives for minutes, or can be read again from outside, is left out in `BACKUP_SKIP_TABLES` (`server/backup.mjs`).
6. Should the team find it under Operations > Database? Add a kind to `server/data-kinds.mjs`. A table that can be archived or deleted there has the columns `shelf`, `shelf_at` and `shelf_by`. Every query that lists, counts or acts on its rows then says `shelf IS NULL`, and what a customer sees of their own says `shelf IS NOT 'deleted'`. `server/check-data-shelf.mjs` looks at both.
7. Add a line to section 4.

A marker in `automation_state` needs no migration. Its key is a name, a colon, and the number it is about: `<name>:<number of the customer, role, application, purchase or application session>`. More may follow after another colon. A key that is built like this goes by itself when the customer is deleted. A new marker and a new setting in `crm_settings` get their line under `keys` in `docs/data-map.json`. The check finds a setting that was forgotten there, but not a marker.

## 3. Export and deletion

| Path | Who | What it does |
| --- | --- | --- |
| `GET /api/application-service/export` | The customer | Their copy of their data, `GradHarbour-account.json` |
| `POST /api/application-service/deletion` with `{confirm:true}` | The customer | Stops the service (`withdrawn`) and adds a row to `service_deletion_requests`, which waits for an owner. Who never had a service gets a day in that row (`goes_on`, 28 days later) and an email. `{keep:true}` takes the day away again |
| `POST /api/staff/application-service/deletion` with `{candidateId}` | An owner | Completes the request (`serviceDeleteAccount`). `{retryFiles:true}` tries again to remove files that are still there |
| `POST /api/staff/data/leave` with `{id, email}` | An owner | The same from Operations > Database, also without a request. The owner types the address of the account. A service that still runs has to be taken away first, and the account of a teammate is refused |
| `DELETE /api/staff/crm/people/:id` | An owner | Erases somebody in Contacts who has no account (`recErase`, `server/crm-records.mjs`). For a customer it answers 409 |
| `POST /api/staff/data/delete`, `/erase` | An owner | One record on the Database page: into the bin, and from the bin away for good. Without the second step it goes after 30 days (`dpNightly`). `/archive` and `/restore` are open to admins too |
| `POST /api/staff/cv-cleanup` | An owner | Tries again to remove the files of CVs that were replaced |
| `/api/staff/data/keep`, `/archive`, `/delete`, `/restore` for an account without a service | The team; deleting is for owners | Keeps it, churns it, gives it a day on which it goes, or takes the last of these back |
| `accountsTurn` (from 04:05 to 05:59 UTC, `server/accounts.mjs`) | Every night | Deletes the accounts without a service whose day has come, one every ten minutes. Gives a new day to one whose email could not be sent |
| `retentionRun` (03:15 UTC), `publicCleanup` (08:00 UTC) | Every day | Remove what is older than its time. The map says at each table how long it is kept |

The steps, one after the other: [WORKFLOWS.md](WORKFLOWS.md), part (f).

### The copy of the customer

It has what we keep about them: the account and its addresses, the form and its draft, what they allowed, CVs, roles with their decisions and steps, applications with status, answers and the notes of the team, emails from and to employers, the pages for an interview that the team showed them, services and what they got for them, their messages and our answers, which emails we sent them and when, job-site accounts, what was filled in on forms, the confirmed facts that a CV may use, and what was done on the account. Website forms, calls and mail are found by the email of the account.

Left out:

- Secrets: the password hash, the tokens of sessions, mailboxes and links, and the sealed passwords.
- Names of teammates, and who recorded what.
- How we work: the settings and orders of ApplyJet, drafts, jobs that were only suggested to the team, how well a role fits, the text of an advert, the notes on a role in the Apply queue, and an offer as the team wrote it down.
- WhatsApp messages, because a number alone does not say whose chat it is.

The scores that were in the copy before are still in it: the ATS score of each CV with its missing keywords, the average score of a run, and the score of a fit check. An evaluation of a person is their data, so only a founder can decide to take one out.

### What the deletion takes away

- **Rows.** `serviceDeleteAccount` runs as one batch: everything goes, or nothing. The tables that hold the customer in `candidate_id` are in the one list at its end, and those with a rule of their own stand above it.
- **What they sent without an account.** Website messages, fit checks, calls, mail to support@, emails that wait, WhatsApp chats, a log-in with another of their addresses, and an entry in Hiring contacts. It is found by the phone numbers they gave and by every address of theirs: the one of the account, the job mailbox, the one for applications, the personal one once they confirmed it, and those the team merged into the account in Contacts. `forgetElsewhere` in `server/forget.mjs` holds the one list of these places.
- **Files.** Proof screenshots go first, and the deletion stops when one of them cannot be removed. CVs and letters go last, up to 100 at a time. What is left waits in `service_file_deletions`.
- **Markers.** Every key of `automation_state` with the number of the customer, or of one of their roles, applications, purchases or application sessions.
- **Coming back.** A hash of each address goes into `crm_suppressions`, so no import adds them to Contacts again.

### What stays, without the person

What the team wrote is the work of the team, so it stays. `forgetTexts` takes the person out of tasks, comments, projects, deals, notes in Contacts, news for the team, and what the team wrote for ApplyJet about another customer. It writes "a deleted customer" in place of their email (in any capitals) and of the names they used in their account, their form, Contacts and the website forms:

- The email goes from every text.
- A text that is about them, or that holds their email, loses every name they used.
- From any other text only the full name goes, and only when nobody else has it.
- Only whole words count. A customer called Ana does not change "Analyst", and Ann Kelly does not change "Mary Ann Kelly".

The activity log keeps what happened and who on the team did it. The customer and the numbers of their roles, applications and CVs are replaced. Tasks lose their link to the customer and the role. An email we sent to an employer for them stays without the customer and without its text, so that nobody is written to too often. `crm_companies` is not changed.

Erase in Contacts does the same for a contact without an account, with "a deleted contact" and one difference: a contact's name stays in a text that is not about them.

### What may be somebody else's

It stays, and the owner is told. A list in `crm_lists` is never changed, because it may find other people too. While a call of theirs is still to come, or is still being taken out of the calendar, the answer is 409 (`forgetCalls`). Afterwards the answer has `textsLeft` (how many texts still hold their full name) and `stays`, a list of these words:

| `stays` | What it means |
| --- | --- |
| `chat` | Their WhatsApp chat, because somebody else gave the same number |
| `calendar` | The Google Calendar of the team may still hold a call with them |
| `lists` | A list saved in Contacts holds their full name or address |
| `name` | They are known by one name only. It stays in texts that are not about them, and is not counted |
| `list` | Their address is on the do-not-contact list of Hiring contacts |
| `inbox` | Their address is the inbox of a company in Hiring contacts, which stays without a name |
| `shared` | Somebody who stays uses one of their addresses too: it is the job mailbox of another customer, or drafts or emails with it are filed under one |

### The test

`server/check-application-service.mjs` fills every table that can hold a customer, deletes the customer, and looks through every column of every table. A new table with a column for a customer, a role, an application or an address fails there until it has a row in the check, and until the deletion clears it.

## 4. Migration history

What each file in `drizzle/` added, in the order in which they run. The numbers `0044` to `0046` were never used. The SQL itself has the last word.

| Migration | Adds |
| --- | --- |
| `0000_hirebridge_portal` | The first tables: `candidates`, `candidate_profiles`, `candidate_cvs`, `cv_cleanup`, `matches`, `applications`, `support_messages`, `early_access_signups` |
| `0001_gradharbour_launch` | `signup_rate_limits`, `staff_activity`, `support_replies`; `withdrawn_at` on `matches` |
| `0002_public_enquiries` | `public_enquiries` |
| `0003_enquiry_status` | `workflow_status` on `public_enquiries` |
| `0004_booking_mail` | `booking_mail` |
| `0005_booking_access` | `booking_access` |
| `0006_customer_tracking` | `application_cv_versions`, and `application_status_events` with its trigger; the CV, the days and the follow-up on `applications`; `review_cv_id` on `matches` |
| `0007_match_decisions` | `match_decision_events` with its trigger |
| `0008_search_preferences` | `candidate_search_preferences` |
| `0009_application_service` | The first application service: `application_permissions`, `application_permission_events`, `delegated_work`, `service_mail`, `service_control`, `service_deletion_requests`, `service_file_deletions` |
| `0010_customer_mail_and_workflows` | `job_mailboxes`, `job_mailbox_states`, `job_feedback`, `job_mail_events`; who answered on `public_enquiries`; more columns on `booking_mail`, `delegated_work` and `service_mail` |
| `0011_pilot_readiness` | `onboarding_drafts`, `availability_replies`; `meeting_json` on `job_mail_events`; more columns on `public_enquiries` and `delegated_work` |
| `0012_pilot_reconciliation` | `vacancy_send_claims`, `recruiter_message_claims`, `pilot_notice_deliveries`; more columns on `delegated_work`, `job_mail_events` and `availability_replies` |
| `0013_site_account_sign_in` | `account_login_attempts`, `account_sessions` |
| `0014_funnel_leads` | `funnel_leads`, `intro_calls` |
| `0015_customer_services` | `service_deliverables`; `kind` and `candidate_id` on `intro_calls`; the score on `application_cv_versions`; the right to work on `candidate_search_preferences`. The table `customer_services` came with `0025` |
| `0016_funnel_growth` | `funnel_events`; the CV check and the day of the quote on `funnel_leads` |
| `0017_staff_roles` | `role` and `granted_by` on `booking_access` |
| `0018_agent_link` | `agent_keys`, `agent_leases`, `agent_records`; `sha256` on `application_cv_versions`; from here on no two accounts have the same email |
| `0019_activity_log` | `tracking_id`, `actor_kind`, `candidate_id` and `details` on `staff_activity`, and the trigger that numbers its lines |
| `0020_email_sign_in` | `account_email_codes` |
| `0021_password_accounts` | `account_passwords`, `account_password_failures`; `purpose`, `name` and `password_hash` on `account_email_codes` |
| `0022_operations_crm` | `crm_settings`, `crm_daily_counts`, `crm_jobs`, `staff_projects`, `staff_tasks`, `staff_task_comments`; the spam check and the source on `public_enquiries`; phone, Google Meet and calendar on `intro_calls` |
| `0023_apply_desk_detail` | `agent_records_extra`; the fit and why a role closed on `matches`; `cover_letter` on `applications`; more about scores on `application_cv_versions` and `service_deliverables` |
| `0024_customer_links_updates` | `candidate_links`, `application_updates`; the mail bridge on `service_mail` |
| `0025_service_access` | `customer_services` |
| `0026_knowledge` | `kb_entries`, `kb_versions`, `kb_meta` |
| `0027_automations` | `automation_rules`, `automation_runs`, `automation_state`, `automation_keys` |
| `0028_customer_setup` | `customer_setups` |
| `0029_crm_records` | Contacts: `crm_imports`, `crm_companies`, `crm_people`, `crm_deals`, `crm_activities`, `crm_lists`, `crm_suppressions` |
| `0030_mail_held_counts` | `mail_held_counts` |
| `0031_whatsapp` | `wa_chats`, `wa_messages` |
| `0032_applydesk_autopilot` | `applydesk_autopilot`, `applydesk_runs`, `applydesk_portal_accounts`, and `applydesk_queue` with the triggers for `needs_person_at` |
| `0033_support_inbox` | `inbound_mail` |
| `0034_applydesk_cloud` | `applydesk_cloud_sessions` |
| `0035_cv_word_copy` | The Word copy of a CV for a role: `docx_*` on `application_cv_versions` |
| `0036_applydesk_connections` | `applydesk_collect_links`; the site, the state and what needs attention on `applydesk_portal_accounts` |
| `0037_ops_alerts_backups` | `ops_alerts`, `ops_runs`, `ops_error_counts`, `ops_backup_files` |
| `0038_cover_letter_text` | `cover_letter_text` on `application_cv_versions` |
| `0039_mail_drafts` | `mail_drafts`: emails to customers that wait for a teammate |
| `0040_ops_usage` | `ops_usage` |
| `0041_mail_draft_notes` | `note` on `mail_drafts`, for the team only |
| `0042_job_sources_forms` | `applydesk_form_entries`: what the cloud browser typed into each form, never a secret; `source` and `decline_reason` on `matches` |
| `0043_hiring_contacts` | `hiring_contacts`, `hiring_contact_optouts` (the do-not-contact list, kept for ever) and `hiring_contact_sends` |
| `0047_scrape_studio` | `job_finds`, `scrape_requests`; `scope` on `agent_keys` |
| `0048_engine_link` | The orders, runs and settings of ApplyJet: `engine_settings`, `engine_orders`, `engine_runs`, `customer_facts`; `run_id` and `eval_json` on `matches`; `run_id` and `order_id` on `application_cv_versions`; `run_id` on `applydesk_runs`; `app_version` and `next_run_at` on `agent_keys`; `candidate_id` and `match_id` on `staff_tasks`; `match_id` on `support_messages`; `meeting_json` on `application_updates`; and indexes for queries that ran through whole tables |
| `0049_team_work` | Who does what ([OPERATIONS.md](OPERATIONS.md), Team work): `staff_people`; `lead_email` on `candidates`; `assignee_email` on `applydesk_queue`, `support_messages`, `public_enquiries` and `intro_calls`; `due_on` on `applydesk_queue`; `recorded_by` on `applications` |
| `0050_jobs_to_lists` | `job_fits`; level, languages and visa on `job_finds`; searches in full, repeating and with progress on `scrape_requests` |
| `0051_run_lists` | Two indexes for the list of runs in Control |
| `0052_staff_menu` | `menu` on `staff_people`: the order of the menu of a teammate |
| `0053_role_timeline` | `role_notes` with two triggers that keep a note that is written over; `role_adverts`; `offer_terms` and `offer_until` on `applications`, with two triggers that finish the task to answer an offer |
| `0054_work_board` | The board of the work that was given, and the bell: `staff_notices` with the triggers `notice_*` that write its lines; `given_by` on `applydesk_queue`, `support_messages`, `public_enquiries`, `intro_calls`, `wa_chats` and `staff_tasks`; who finished what, and when |
| `0055_staff_applications` | The access Applications: `access` on `booking_access`, and a trigger that empties it for an admin. The role stays `bookings` beside it, so an older version of the site gives Bookings and never more |
| `0056_computers` | The computers of the team: `agent_invites`; `holder`, `label`, `system`, `works` and `problem_json` on `agent_keys` |
| `0057_writer_rules` | `writer_rules`, `writer_rules_versions`; `more_json` on `job_finds` |
| `0058_pause_until` | A pause until a day: `paused_until` on `applydesk_autopilot`. An older version of the site does not know the day, and leaves it there when it starts or pauses somebody. So after going back to one, and before this one goes live again, look at the customers with a day, then run: `UPDATE applydesk_autopilot SET paused_until = NULL WHERE paused_until IS NOT NULL AND (running = 1 OR updated_at >= '<when the older one went live>')`. Without it, a customer who was paused for good starts again on the old day |
| `0059_cv_window` | The window of a CV: `cv_papers`, `engine_order_papers`, `interview_pages`; `bulk` on `engine_orders` |
| `0060_employer_emails` | `employer_mails`: what an employer's email said, and what followed from it |
| `0061_outreach` | Emails to people who hire: `outreach_rounds`, `outreach_mails`; `outreach_json` on `applydesk_autopilot`; the company, the country, the state of the mail and more on `hiring_contacts`. After it nothing is sent by itself: an owner allows it, and a person starts a round |
| `0062_job_mailboxes` | The two addresses of a customer, and the job mailbox read in the cloud: `customer_addresses`, `job_inboxes`, `job_inbox_ids` |
| `0063_connect_links` | A Gmail connected with a button in an email: `connect_links`; `can_send` on `job_mailboxes` (1 for those that were there, 0 for new ones); and the count `google-connections`, which starts with the mailboxes that were there |
| `0064_cv_templates` | `cv_templates`; `made_json` on `application_cv_versions`. An older version of the site does not know a template of ours, and takes the values for everybody |
| `0065_files_checked` | `files_checked` on `application_cv_versions`: the files were opened and have no trace of a program |
| `0066_staff_animal` | `animal` on `staff_people`: the picture a teammate chose |
| `0067_start_form` | Adding a computer is seen step by step: `steps_json` and `stuck_json` on `agent_invites`; `computer` on `applydesk_autopilot`. An older version of the site does not know it, and gives the customer to any computer |
| `0068_form_questions` | `form_questions`: what a form asks and no saved answer says; `code_tried_at` on `applydesk_cloud_sessions`. An older version of the site does not read them: the role waits in Needs a person, with the questions in its note |
| `0069_window_link` | The ApplyJet window and Operations: `window_forms`, `window_looks`, `push_devices`. An older version of the site does not know them: the window works by itself, and says that Operations does not see it |
| `0070_writer_texts` | More prompts that the team can change: `writer_texts`, `writer_texts_versions`. An older version of the site answers forms with the standard text of the program |
| `0071_studio_inside` | Scrape Studio runs inside the site: `scrape_sources`; `jobs_json` on `scrape_requests`. With an older version of the site, requests wait |
| `0072_job_search` | `job_searches`; on `job_finds` the countries, the way of working, the kind of contract, the first day, the day it was posted again, the languages in groups, and the pay as numbers. An older version of the site leaves them empty |
| `0073_database_page` | Operations > Database: `shelf`, `shelf_at` and `shelf_by` on the 15 tables whose rows can be archived or deleted there. An older version of the site does not know the mark, and shows these rows as before |
| `0074_accounts_leave` | An account that never had a service can go by itself on a day: `how`, `goes_on` and `by_email` on `service_deletion_requests`, `used_on` on `candidates`. An older version of the site shows such an account as a request that waits for an owner |
| `0075_email_marketing` | Emails with tips and offers: `mailings`, `mailing_sends`, and `tips` and `tips_at` on `candidates`. An older version of the site does not know them: what still waits to go out stays where it is |
| `0076_person_alerts` | A form that waits for a person: `staff_alerts` (how each owner and admin hears of it, and of what), `mailed_at` on `window_forms`. An older version of the site writes only to the person of the computer, as before |
| `0077_linkedin` | LinkedIn for a customer: `linkedin_work` (the page of the profile, what was seen on it, the new texts and points) and `linkedin_people` (whom they write to, and the words). An older version of the site does not know them, and nothing waits there: every step is one of a person |
| `0078_app_numbers` | Two indexes, for the numbers of today in the ApplyJet app: `job_fits_changed`, `outreach_mails_sent`. An older version of the site needs nothing of them |
| `0079_customer_vaults` | Passwords for career pages: `customer_vaults`; `made_at`, `used_at`, `refused`, `making` and `page` on `applydesk_portal_accounts`; the index `staff_activity_viewed`, for the limit of 20 passwords an hour for one person. An older version of the site does not know them: nothing signs in by itself, and a person puts every password in by hand, as before |
| `0080_wishes` | What somebody says to the ApplyJet app ("make the summary shorter") on its way to a computer of the team and back: `app_wishes`. A row lives a minute. An older version of the site does not know them, and nothing waits there |
| `0081_missed_answers` | `missed` on `form_questions`: what was typed into the list of an employer’s page and is not in it. An older version of the site asks the same again without saying why |
| `0082_cv_facts` | `facts_wrong` on `application_cv_versions`: what a CV says about a job that the confirmed facts do not say. An older version of the site does not look at it, and such a CV could be approved there |
| `0083_queue_order` | `own_order` on `applydesk_queue` and `job_fits`: the place that the team gave to a role by hand in the Rooms. An older version of the site does not look at it: there the best goes first, as before |
| `0084_orders_by_role` | An index, for the job filter of the ApplyJet app: `engine_orders_role`. An older version of the site needs nothing of it |
| `0085_form_pressed` | `pressed_at` on `window_forms`: when ApplyJet itself pressed Submit, once for a role ([APPLYJET-WINDOW.md](APPLYJET-WINDOW.md#submit-by-itself)). An older version of the site does not look at it |
