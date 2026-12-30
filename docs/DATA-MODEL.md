# GradHarbour data model

Every D1 table, with what it is for, who writes and reads it, whether it holds personal data and how it is removed. Part of the set [ARCHITECTURE.md](ARCHITECTURE.md), [DATA-MODEL.md](DATA-MODEL.md), [WORKFLOWS.md](WORKFLOWS.md). See also [DATA-STORAGE.md](DATA-STORAGE.md).

Sources: the migrations `drizzle/0000` to `drizzle/0072` and a search of `server/*.mjs` for each table name. "Written by" and "read by" name the module (file `server/<name>.mjs`) that has an `INSERT`, `UPDATE` or `DELETE` (write) or a `FROM` or `JOIN` (read) on the table. A module list ending in "and others" is shortened. Column lists show the key columns, not every column. `agent_records` and `agent_records_extra` are written with a table name built in code, so the search shows no writer; their writer is `agents.mjs`.

State: 99 tables with `0052`, which adds only one column, the order of the menu of a teammate. All of them are on the live database (25 December 2026). `0053` adds two and `0054` one (`staff_notices`). `0058` adds no table, only the day a pause ends, and `0059` adds three more (section 8, not live yet). The 80 tables up to `0034` are described first here, later ones where they belong. Migrations `0033` (`inbound_mail`) and `0034` (`applydesk_cloud_sessions`) are on the branch `apply-desk-autopilot-design` and not applied to the live database. All other tables are live (migration `0032` applied with PR 46). The ApplyJet autopilot (Tasks 1 to 10 and 13 to 20) is built and reviewed on the branch and adds no table after `0034`; the cloud run writes one `applydesk_runs` row per customer through `POST /api/agent/runs`.

Migrations `0044` to `0046` were never used.

Update of 23 December 2026: that branch is merged into `main`, so "branch" here and "branch only" in the list of migrations are history. The migrations after `0034` are in that list too.

Rules for changing the schema (AGENTS.md): migrations only add, an applied migration is never edited, and nobody runs SQL on the live database without a founder's written OK.

Legend for the personal data column: Yes means the table holds data about an identifiable person. No means none. Mixed means some rows or columns do.

## 1. Entity relationships

The main chain, from a customer to what they see:

```mermaid
erDiagram
  candidates ||--o| candidate_profiles : has
  candidates ||--o{ candidate_cvs : uploads
  candidates ||--o| application_permissions : consents
  candidates ||--o{ customer_services : buys
  candidates ||--o| applydesk_autopilot : switch
  candidates ||--o{ matches : receives
  matches ||--o{ match_decision_events : decided
  matches ||--o| applications : becomes
  matches ||--o| applydesk_queue : queued
  matches ||--o{ applydesk_cloud_sessions : cloud
  applications ||--o{ application_status_events : history
  applications ||--o{ application_updates : replies
  matches ||--o{ application_cv_versions : tailored_cv
  candidates ||--o{ support_messages : writes
  support_messages ||--o{ support_replies : answered
  candidates ||--o{ applydesk_portal_accounts : vault
  candidates ||--o{ applydesk_collect_links : collect
  candidates ||--o{ delegated_work : engine_work
  delegated_work ||--o{ job_mail_events : mail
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

The links are by `candidate_id` and `match_id` columns. Foreign keys are declared in migrations only in some places (for example `ON DELETE CASCADE` on `support_replies`, `customer_services`, `customer_setups`, `automation_runs`, `intro_calls.candidate_id`, `job_mail_events`, `wa_messages`). Elsewhere the deletion code removes rows explicitly (section 14).

In short: a customer (`candidates`) has a profile, CVs and saved application details. Agents or staff add `matches` (a role found for them). A named team member approves or declines it (`match_decision_events`); the customer approves nothing and can stop an application. An approved match goes through the Apply queue (`applydesk_queue`) and becomes an `applications` row when applied. `application_status_events` keeps the status history. `application_updates` keeps replies and follow-ups. `application_cv_versions` holds the tailored CV for the match.

## 2. Identity and customer record

| Table | Purpose | Key columns | Written by | Read by | Personal data | Retention and deletion |
| --- | --- | --- | --- | --- | --- | --- |
| `candidates` | One row per customer account | `id`, `email` (unique, case-insensitive since `0018`), `created_at`, `lead_email` (`0049`: the teammate responsible for this customer, team only) | `common` (ensureCandidate), `customer-setup`, `team-work` (the lead), `application-admin` (delete) | Almost every module | Yes | Deleted last in the account deletion |
| `candidate_profiles` | Name, location, education, target roles, skills, preferences | `candidate_id`, `name`, `location`, `target_roles`, `skills` | `candidates` | `candidates`, `customer-file`, `customer-services`, `applydesk-*`, `staff`, `workflow` and others | Yes | Account deletion |
| `candidate_cvs` | Metadata of the customer's current CV PDF (file in R2) | `candidate_id`, `id`, `filename`, `bytes` | `cvs` | `cvs`, `agents`, `application-jobs`, `customer-file` and others | Yes | Replaced on upload (old file queued in `cv_cleanup`); account deletion removes the row and queues the file |
| `cv_cleanup` | Old CV files whose R2 delete is pending | `id`, `candidate_id`, `ready` | `cvs`, `application-jobs` | `cvs`, `workflow`, `application-admin` | Low (ids only) | Row deleted after the file is removed. Staff can retry with `POST /api/staff/cv-cleanup`. |
| `candidate_search_preferences` | Role family, seniority, pay floor, keywords, weekly goal; later columns add permission type and end date (`0015`, self-declared) | `candidate_id`, `role_family`, `keywords`, `weekly_goal` | `search-preferences` | `agents`, `customer-services`, `workflow`, `search-preferences` | Yes | Account deletion |
| `candidate_links` | The customer's LinkedIn address. A save also writes it to the application form and its draft (`profile_json`), and a changed link in the customer's own form or in the team's set-up form is saved here | `candidate_id`, `linkedin_url` | `customer-links` | `customer-links`, `customer-services` | Yes | Account deletion |
| `application_permissions` | The customer's application service: mode (`active`, `paused`, `withdrawn` = stopped), revision, CV and saved details | `candidate_id`, `mode`, `revision`, `cv_id`, `profile_json` | `application-service`, `customer-setup` | `agents`, `application-jobs`, `applydesk-*`, `customer-services`, `staff` and others | Yes | Account deletion. Stopping sets mode `withdrawn` first. |
| `application_permission_events` | History of the service: turned on, paused, stopped | `candidate_id`, `revision`, `mode`, `occurred_at` | `application-service`, `customer-setup` | `customer-file`, `application-admin` | Yes | Account deletion |
| `onboarding_drafts` | The customer's saved application form and chosen CV | `candidate_id`, `cv_id`, `profile_json` | `application-service`, `customer-setup` | `application-service`, `customer-setup`, `staff`, `customer-file` | Yes | Account deletion |
| `customer_setups` | Log of what staff did on the customer's behalf (create, upload CV, turn service on) | `candidate_id`, `revision`, `action`, `channel`, `staff_email` | `customer-setup` | `customer-setup` | Yes | `ON DELETE CASCADE` from `candidates` |
| `customer_services` | Paid services a customer holds, with dates; removal keeps history | `candidate_id`, `service`, `purchased_on`, `expires_on`, `removed_at` | `service-access` (owner) | `service-access`, `agents`, `applydesk-vault`, `workflow` and others | Yes | `ON DELETE CASCADE`; also in the deletion list |
| `service_deliverables` | CV and LinkedIn deliverables and their status | `candidate_id`, `service`, `status`, `file_url` | `customer-services` | `customer-services`, `customer-file`, `crm-export`, `workflow` | Yes | Account deletion |
| `early_access_signups` | Early-access list (email and consent version) | `email`, `consent_version` | `public` | `application-admin`, `customer-file` | Yes | Removed by email in account deletion and by Erase in Contacts; otherwise unclear (no cron cleanup found) |

## 3. Matches, applications and customer messages

| Table | Purpose | Key columns | Written by | Read by | Personal data | Retention and deletion |
| --- | --- | --- | --- | --- | --- | --- |
| `matches` | A role found for a customer | `id`, `candidate_id`, `company`, `role`, `url`, `decision`, `decided_at`, `review_cv_id`, `source` and `decline_reason` (`0042`, team only) | `agents`, `staff`, `candidates`, `application-jobs`, `cvs`, `application-admin` | `candidates`, `agents`, `applydesk-*`, `customer-file`, `tracking`, `workflow` and others | Yes | Account deletion |
| `match_decision_events` | One row per approve or decline | `match_id`, `candidate_id`, `decision`, `occurred_at` | `application-admin` (decision) | `candidates`, `application-admin` | Yes | Account deletion |
| `application_cv_versions` | Tailored CV per match (file in R2); `ats_score` and `ats_missing_json` hold the keyword match; `docx_key`, `docx_filename`, `docx_bytes`, `docx_sha256` (nullable, `0035`) describe its Word copy, which application forms get (founder rule, 15 Dec 2026); `cover_letter_text` (nullable, `0038`) is the cover letter the cloud run wrote for it; `made_json` (nullable, `0064`) says what it was made with: by whom (`tool`, `person`, `site`), the version of the tool, the template in force and its values, and `layout`, all values of the window Layout, when a person chose them. Empty for older CVs, for the team only; `files_checked` (`0065`) is 1 when the server found no trace of a program in its files | `id`, `candidate_id`, `match_id`, `filename`, `bytes` | `cvs`, `application-jobs`, `application-admin` | `agents`, `applydesk-*`, `customer-services`, `staff` and others | Yes | Account deletion queues the file for R2 removal |
| `applications` | A job application the team made or recorded | `id`, `match_id`, `status`, `notes`, `evidence_url`; later columns include `first_interview_at` and `recorded_by` (`0049`: the teammate who recorded it; empty for the customer, the software and older rows), `offer_terms` and `offer_until` (`0053`: what an employer offers in their words, and the last day to answer; team only) | `agents`, `staff`, `application-jobs`, `job-messages`, `application-admin` | `agents`, `applydesk-autopilot`, `customer-*`, `tracking`, `workflow` and others | Yes | Account deletion |
| `role_notes` | Every note of the team on a role, with its writer and its day (`0053`), for the team only. The newest also stands in `applications.notes`, or in `applydesk_queue.note` while the role has no application. Two triggers (`role_note_of_application`, `role_note_of_queue`) keep a note that somebody writes over | `id`, `match_id`, `candidate_id`, `kind` (`application`, `queue`), `body`, `written_by` | `role-timeline`, `staff`, `agents`, the triggers | `role-timeline`, `application-admin` | Yes | Whoever wrote a note, an admin or an owner can take it away; account deletion |
| `role_adverts` | The text of the advert of a role (`0053`), for the team only, shown as text and never as HTML | `match_id`, `body` (at most 60,000 characters), `agent`, `read_at` | `role-timeline` | `role-timeline` | No | Not in the backup, the tool can send it again. Account deletion; goes with its role |
| `application_status_events` | Status history of an application | `application_id`, `status`, `occurred_at` | `application-admin` | `tracking`, `customer-services`, `workflow` | Yes | Account deletion |
| `application_updates` | Replies and follow-ups on an application (sender, subject, time, source) | `application_id`, `candidate_id`, `source`, `category`, `sender`, `subject`, `record_key` | `customer-links`, `interviews`, `application-admin` | `agents`, `applydesk-autopilot`, `customer-links`, `interviews`, `job-updates`, `workflow` and others | Yes | Account deletion |
| `employer_mails` | What an employer's email said and what followed from it (`0060`): sender, subject, day and the one or two sentences that decided, never the email: the job inbox asks Gmail for the whole one each time somebody opens it. Team only; the customer's data download has the sentences | `candidate_id`, `application_id`, `choices_json`, `said`, `why`, `state`, `answer`, `before_json` | `employer-mail` | `employer-mail`, `applydesk-autopilot`, `interviews`, `application-admin` | Yes | Account deletion |
| `support_messages` | Customer's dashboard messages to the team, with the team's reply | `id`, `candidate_id`, `match_id` (`0048`: the application it is about, when the customer chose one), `message`, `reply`, `replied_at`, `assignee_email` (`0049`: its own person, team only) | `candidates`, `staff`, `team-work`, `support-inbox`, `details-checklist`, `applydesk-autopilot` | `staff`, `crm`, `support-history`, `customer-file`, `workflow` | Yes | Account deletion |
| `support_replies` | Thread of replies to a support message | `message_id`, `reply`, `actor_email` | `staff`, `candidates`, `details-checklist`, `applydesk-autopilot`, `application-admin` | `staff`, `customer-file`, `support-history` | Yes | `ON DELETE CASCADE` from `support_messages`; also in deletion |
| `inbound_mail` | Mail received at `support@` (branch, `0033`) | `message_id`, `from_address`, `subject`, `body`, `candidate_id`, `status` | `public`, `support-inbox` | `public`, `support-inbox` | Yes | Mail with no customer (`candidate_id` empty) is deleted after 90 days by the daily cron. A customer's mail goes with account deletion. |
| `hiring_contacts` | Work addresses of HR, talent and hiring-manager contacts copied from the DSM Ops Console or Scrape Studio (`0043`), or uploaded by the team (`0061`); never personal webmail or a do-not-contact address | `email`, `company_domain`, `kind`, `verification`; for the HR emails (`0061`): `company_key`, `first_name`, `country`, `tag`, `note`, `source_url`, `source_on`, `invites`, `upload_id`, `mail_state` (empty, `look`, `bounced`, `left`), `last_mail_at`, `rest_until` | `applydesk-contacts` (agent push, do-not-contact), `outreach-people`, `outreach`, `outreach-read`, `retention`, `forget` | `applydesk-contacts` (staff Hiring contacts) | Yes (third parties' work addresses) | Removed when the address is put on the do-not-contact list here or in the Ops Console, when the person is deleted or erased in Contacts, 30 days after an upload when nobody wrote to that named person, and 365 days after the last email |
| `hiring_contact_optouts` | The do-not-contact list for hiring contacts (`0043`). A row `*@example.ie` means nobody at that company (`0061`) | `email`, `source` (`gradharbour` or `ops-console`), `recorded_at` | `applydesk-contacts`, `forget` | `applydesk-contacts`; `GET /api/agent/contacts/optouts` | Yes (address only) | Kept forever by design (S.I. 336/2011), also of somebody who was erased, with no other reason than that |
| `outreach_rounds` | A round of HR emails: what a person chose, looked at and started (`0061`). Whether it runs stands only here | `state` (`draft`, `running`, `stopped`, `done`), `choice_json` (numbers of customers, never an address of an employer), `made_by`, `started_by`, `stopped_by` | `outreach`, `outreach-keep` | `outreach` (staff Hiring contacts) | Low (numbers of customers) | Drafts 30 days, others 365 days. A deleted customer is taken out of `choice_json` |
| `outreach_mails` | One HR email from a customer's job mailbox, or by hand (`0061`). `step`: 0 the owner's test, 1 first, 2 follow-up, 3 and more our own answers | `candidate_id` (empty once the customer is deleted), `email`, `company_key`, `site`, `kind`, `state` (`planned`, `held`, `sending`, `unsure`, `sent`, `bounced`, `stopped`), `act` (names one hand-out), `token` (the public link `/w/<token>`), `answer` | `outreach`, `outreach-read`, `outreach-keep`, `forget` | `outreach`, `role-timeline`, `customer-reports`, `customer-dashboard`, `application-admin` (download) | Yes | Never sent: 30 days after the round. Sent: 365 days. Account deletion removes what was not sent and empties the rest: address, company, day and token stay, for the limits and for the link that says no |
| `hiring_contact_sends` | A hiring-contact email a team member sent by hand for a role (`0043`); nothing writes it since `0061` | `email`, `match_id`, `candidate_id`, `sent_by`, `sent_at` | `applydesk-contacts`, `forget` | `applydesk-contacts` | Yes | Account deletion (by `candidate_id`). When the contact is erased, the row stays without the address |
| `job_finds` | Jobs that Scrape Studio found and checked (`0047`, [SCRAPE-STUDIO.md](SCRAPE-STUDIO.md)); one row per job, compared by its link without tracking; a new link or number of the same job moves its row (`srMatch`); never the text of the advert | `link` (unique), `studio_id`, `title`, `company`, `company_site`, `place`, `url`, `fresh_on`, `status` (`open`, `closed`, `dropped`), `updated_at`, `listed_at`; what the advert says about itself (`0050`): `level`, `written_in`, `visa` (`offers`, `refuses`, empty when it does not say); for the search (`0072`): `country`, `way`, `terms`, `first_on`, `reposted_on`, `speaks`, `speaks_plus`, `pay_low`, `pay_high`, `pay_money`, `pay_per`; `more_json` (`0057`): what it said that we do not know yet, names and short values, at most 2 KB | `scrape-studio` (agent key) | `scrape-studio` (staff Jobs found, `GET /api/agent/jobs`), `job-fits` | No | 7 days after the employer last showed it, or the days the team chose (5 to 90); one that is a role of a customer until 60 days after it closed. Every night, at most 8,000 (`jobsNightly`, `retention`). Not in the backup |
| `scrape_requests` | What the team asks Scrape Studio for (`0047`); never a customer's name or address | `kind` (`project`, `employer`, `search`, `contacts`), `value`, `place`, `state`, `asked_by`, `found`; `ask_json` (a search in full), `repeat` (`morning`, `twice`), `next_at`, `progress_done`, `progress_total`, `progress_at` (`0050`); `jobs_json`, the numbers of the jobs it found (`0071`) | `scrape-studio` (staff, agent key), `studio-run` | `scrape-studio`, `studio-run` | Low (the teammate's email) | Finished ones: as long as the jobs. One that repeats stays until it is cancelled |
| `job_searches` | Searches the team keeps under Jobs found (`0072`): the filters as they stand in the address of the page. Never a customer | `query` (unique), `made_by`, `made_at` | `job-list` | `job-list` | Low (the teammate's email) | Kept until somebody takes it off, at most 40 |
| `scrape_sources` | The employers Scrape Studio reads (`0071`): one public job list a row. Nothing about a customer | `board` (the system and the name there, `greenhouse:acme`), `name`, `site`, `agency`, `chosen` (picked by the team), `state` (`on`, `off`), `read_at`, `tried_at` (the last look; while `blank` counts, the look it counts from; empty: read again with the next request), `jobs`, `problem`, `misses` (trouble in a row), `blank` (how often in a row the list was empty, far shorter or not there, each at least 6 hours after the one before), `added_by`, `changed_by` | `studio-run` | `studio-run`, `scrape-studio` | Low (the teammate's email) | Kept; one that is not read any more is `off` |
| `job_fits` | Which job found suits which customer, for the team only (`0050`); a job and a customer once, so what was skipped or taken off does not come back by itself | `candidate_id`, `job_id`, `score`, `why_json`, `state` (`suggested`, `added`, `skipped`, `undone`), `match_id`, `batch_id`, `changed_by` | `job-fits` | `job-fits` (staff Jobs found) | Yes (how well a job fits a person) | `ON DELETE CASCADE` from `candidates` and from `job_finds`, so it goes with the customer and with the advert. Not in the customer's own copy of their data (the roles made from it are), and not in the backup |

## 4. Sign-in

| Table | Purpose | Key columns | Written by | Read by | Personal data | Retention and deletion |
| --- | --- | --- | --- | --- | --- | --- |
| `account_login_attempts` | Google sign-in state: hash of state, PKCE verifier, nonce, destination | `state_hash`, `verifier`, `nonce`, `destination`, `expires_at` | `account-auth` | `account-auth` | No | Deleted when used or expired (10 minutes) |
| `account_sessions` | Signed-in sessions; only a SHA-256 hash of the cookie token | `token_hash`, `account_id`, `email`, `name`, `expires_at` | `account-auth`, `account-email`, `forget` | same, `customer-file` | Yes | 12-hour life; deleted at sign-out and expiry; account deletion and Erase in Contacts |
| `account_email_codes` | Pending email sign-in codes (hash, tries) | `token_hash`, `email`, `code_hash`, `tries`, `expires_at` | `account-email`, `forget` | `account-email`, `customer-file` | Yes | Deleted when used; codes older than a day deleted; account deletion and Erase in Contacts |
| `account_passwords` | Password hash (PBKDF2, sealed with `GRADHARBOUR_PASSWORD_KEY`) | `email`, `name`, `password_hash` | `account-email`, `forget` | `account-email`, `customer-file` | Yes | Account deletion and Erase in Contacts; never with an address of the team |
| `account_password_failures` | Wrong-password counter; five in a row pauses sign-in | `email`, `failures`, `paused_until` | `account-email`, `forget` | `account-email`, `customer-file` | Yes | Old rows deleted daily by `account-email`; account deletion and Erase in Contacts |

## 5. Staff, tasks and audit

| Table | Purpose | Key columns | Written by | Read by | Personal data | Retention and deletion |
| --- | --- | --- | --- | --- | --- | --- |
| `booking_access` | Team access list: email, role (`admin`, `bookings`), enabled. `access` = `applications` beside `role` = `bookings` is the access Applications, so a version of the site that does not know the column gives that person Bookings and never more | `email`, `role` (added `0017`), `access` (added `0055`), `enabled` | `staff` (owner only) | `staff`, `crm`, `pilot-operations` | Yes (staff) | Disabled or removed by an owner. The owner emails are not stored here. They come from `GRADHARBOUR_OWNER_EMAIL`. |
| `staff_activity` | Audit log: who did what, when, with a tracking id; later columns add `candidate_id`, `details` | `actor_id`, `actor_email`, `action`, `subject_id`, `occurred_at` | `common` (trackActivity), `staff`, `customer-file`, `application-admin`, `forget` | `staff`, `customer-file`, `common` | Yes | Kept. On account deletion the customer's identity is replaced by `deleted-account` and `details` and `candidate_id` are cleared, also in the lines from before they were signed in. Erase in Contacts does the same for somebody who has a log-in and no account. |
| `staff_projects` | Task projects. Not used since 30 December 2026 | `id`, `name`, `owner_email`, `status`, `due_on` | `crm-tasks` | `crm-tasks`, `crm-export` | Staff email | Deleted by an owner (`delete` permission). Account deletion takes the customer's email and names out of the name and description. |
| `staff_people` | What one teammate set for the shared work (`0049`): days away and who covers, roles a day, the morning email. No row: the values for everybody (`crm_settings`, key `work`). The animal they chose as their picture (`animal`, `0066`). And the order they gave the pages of their menu (`menu`, `0052`), which is theirs alone and does not count in `version` | `email`, `away_from`, `away_until`, `cover_email`, `daily_limit`, `daily_mail`, `menu`, `version` | `team-work` | `team-work`, `worker` | Staff email | Kept. It holds no customer |
| `staff_notices` | The lines of the bell of each teammate (`0054`): what somebody else did, by the numbers of the record and of the customer, never by name. Only news from an owner or admin holds a text: one row without an address, and one line for each reader whose `ref_id` is its id | `id`, `email`, `kind`, `ref_kind`, `ref_id`, `candidate_id`, `many`, `due_on`, `by_email`, `read_at`, `title`, `body` | triggers of `0054`, `notices` | `notices`, `live` | Staff email | Lines older than 60 days go in the daily run. Goes with the customer (`ON DELETE CASCADE`) and with the access of its reader. Not in a customer's download: it is a note of the team |
| `staff_tasks` | Team tasks, including those the autopilot creates. The one to answer an offer has the id `offer-` and the id of its application (`staff`); triggers of `0053` finish it when there is nothing left to answer | `id`, `project_id`, `title`, `status`, `assignee_email`, `contact_email`, `enquiry_id`, `checklist`, `candidate_id` and `match_id` (`0048`), `given_by` and `done_by` (`0054`: who gave it, and who finished it; empty for the software) | `crm-tasks`, `team-work`, `automations`, `applydesk-autopilot`, `crm-records` | `crm-tasks`, `crm`, `customer-file`, `funnel`, `applydesk-autopilot` | Mixed | Account deletion keeps the task without the customer: no contact email, their email and name taken out of the title, notes and checklist (section 14) |
| `staff_task_comments` | Comments on tasks | `task_id`, `author_email`, `body` | `crm-tasks` | `crm-tasks` | Staff email | `ON DELETE CASCADE` from `staff_tasks`. Account deletion takes the customer's email and names out of the text. |

## 6. Public funnel and CRM

| Table | Purpose | Key columns | Written by | Read by | Personal data | Retention and deletion |
| --- | --- | --- | --- | --- | --- | --- |
| `public_enquiries` | Website messages and bookings by email | `id`, `reply_email`, `message`; later columns add status, spam and enquiry kind (`0003`) and `assignee_email` (`0049`: its own person) | `public`, `funnel`, `funnel-growth`, `crm`, `crm-records`, `customer-services`, `staff`, `support-inbox` | `crm`, `staff`, `public`, `mail`, `workflow` and others | Yes | Deleted after 90 days by the daily cron (`publicCleanup`). Account deletion and Erase in Contacts remove those from every address of the person (section 14); those from the account's email are in the export. |
| `booking_mail` | Mail queue for `booking-mail.gs` (older path) | `enquiry_id`, `kind`, `lease_id`, `sent_at` | `mail` | `mail`, `crm`, `crm-booking`, `staff`, `workflow` | Indirect | `ON DELETE CASCADE` from `public_enquiries` |
| `funnel_leads` | Fit check and CV check leads | `id`, `name`, `email`, `phone`, `country`, `visa_type`, `permission_end`, `target_role`, `score`, `consent_version`, `marketing_opt_in`, `status`; later columns for CV check (`source`, `cv_score`) | `funnel`, `funnel-growth`, `public`, `crm-booking`, `crm-records`, `customer-setup` | `funnel`, `crm`, `customer-file`, `form-details` and others | Yes | Deleted 12 months after last update unless the person became a customer (`status='converted'`). Account deletion and Erase in Contacts remove those from every address of the person (section 14). |
| `intro_calls` | Free intro calls and customer 1-on-1 sessions | `id`, `lead_id`, `name`, `email`, `starts_at`, `status`, `kind`, `candidate_id` (since `0015`), `assignee_email` (`0049`: who holds the call), `done_at` and `done_by` (`0054`: when somebody said how it went, and who) | `funnel`, `funnel-growth`, `crm`, `crm-booking`, `crm-records`, `customer-services`, `public` | `funnel`, `crm`, `crm-booking`, `customer-file`, `mail` and others | Yes | Past calls with no customer are deleted after 12 months unless the lead is converted or recently active. Customer sessions are removed with the account (`ON DELETE CASCADE`). |
| `funnel_events` | Anonymous step counts per day | `day`, `event`, `total` | `funnel-growth` | `funnel-growth` | No | Kept (counts only) |
| `signup_rate_limits` | Public form rate limit windows | `bucket`, `window`, `attempts` | `public` | `public` | Indirect (hashed bucket) | Rows before the current 15-minute window deleted by the daily cron |
| `crm_settings` | Key and JSON value settings | `key`, `value`, `updated_by` | `crm`, `crm-records`, `applydesk-autopilot`, `whatsapp`, `workflow` | same, `crm-booking` | Staff and number settings | Keys found in code: `support` (support hours and reply time), `applydesk`, `bridge`, `calendar_busy`, `records_sync`, `website`, `whatsapp`, `workflow_canvas`, `outreach` (limits, firm and wordings of the HR emails), `outreach_switch` (whether they may be sent; a row of its own, so that an old settings page cannot turn sending on again). Other keys may exist (unclear). |
| `crm_jobs` | Queue of outgoing company mail and calendar jobs for the bridge | `kind`, `topic`, `ref_id`, `recipient`, `dedupe`, `lease_until`, `done_at` | `crm` | `crm`, `automations`, `workflow` | Yes (recipient) | Done jobs deleted after 30 days |
| `crm_daily_counts` | Daily counters (sent mail and similar) | `day`, `name`, `total` | `crm` | `staff` | No | Kept |
| `mail_held_counts` | Daily count of mail held back | `day`, `name`, `total` | `crm` | `staff`, `workflow` | No | Kept |
| `crm_people` | Contacts: people (leads, recruiters, customers' links) | `id`, `email`, names, `company_id`, `lifecycle`, `consent`, `do_not_contact`, `candidate_id`, `merged_into`, `import_id` | `crm-records`, `application-admin` | `crm-records`, `application-admin` | Yes | Account deletion removes the customer's person row and anything merged into it, except a row whose address has an account of its own: that one stands on its own again |
| `crm_companies` | Contacts: companies | `id`, `name`, `domain`, `owner_email`, `merged_into` | `crm-records` | `crm-records` | Low | Kept |
| `crm_deals` | Contacts: deals. Not used since 30 December 2026 | `id`, `stage`, `amount_cents`, `person_id`, `company_id` | `crm-records` | `crm-records` | Mixed | Account deletion keeps the deal: the person link is emptied, their email and names are taken out of the name and the lost reason |
| `crm_activities` | Contacts: timeline entries | `kind`, `person_id`, `company_id`, `deal_id`, `body`, `external_ref` | `crm-records`, `application-admin` | `crm-records`, `application-admin` | Yes | Account deletion removes the customer's activities, and takes their email and names out of the notes on a deal, a company or another person |
| `crm_imports` | Import batches (can be undone) | `id`, `source`, `file_name`, rows counts, `undone_at` | `crm-records` | `crm-records` | Low | Kept |
| `crm_lists` | Saved filters | `name`, `object`, `filter` | `crm-records` | `crm-records`, `forget` | Maybe (a name or email in the search) | Kept; after a deletion the owner is told when one holds that person's name or address |
| `crm_suppressions` | Hash of an email that must not be added again | `email_hash`, `reason` | `crm-records`, `application-admin` | `crm-records`, `applydesk-contacts` | Hash only | Kept on purpose, so an erased person is not re-imported |

## 7. Application engine (older path) and pilot

These are the tables of the original application service (`application-service.mjs`, `application-jobs.mjs`, `docs/APPLICATION-SERVICE.md`). Real submissions are off.

| Table | Purpose | Key columns | Written by | Read by | Personal data | Retention and deletion |
| --- | --- | --- | --- | --- | --- | --- |
| `delegated_work` | One unit of engine work per vacancy: states `matched`, `checking`, `submitted`, `skipped`, `action`, `declined`, `emailed` | `id`, `candidate_id`, `vacancy_key`, `vacancy_json`, `state`, `reason`, `cv_id`, `confirmation`, `action_url` | `application-jobs`, `job-messages`, `job-updates` | `agents`, `application-*`, `customer-services`, `job-*`, `pilot-*` | Yes | Account deletion (refused while a row is `checking` or the run lease is held) |
| `service_mail` | Queue of customer emails (weekly and monthly reports, welcome, service emails, pilot notices). A sent report stays: it is the customer's Reports tab | `id`, `candidate_id`, `kind`, `work_id`, `next_at`, `sent_at`, `payload_json` | `application-jobs`, `application-service`, `customer-links`, `customer-setup`, `job-mailbox`, `job-messages`, `job-updates`, `pilot-notices`, `service-access` | `application-*`, `applydesk-autopilot`, `customer-*`, `job-updates`, `pilot-*` | Yes | Account deletion |
| `service_control` | Engine switches and run state | `key`, `value` | `application-jobs`, `job-updates`, `pilot-notices` | `application-*`, `job-updates`, `pilot-*` | No | Keys seen: `lease`, `last_run`, `previous_run`, `integration:<name>`, `pilot:source-incident` |
| `service_deletion_requests` | Customer asked for deletion | `candidate_id`, `requested_at` | `application-admin` | many (blocks work for that customer) | Yes | Removed in the deletion |
| `service_file_deletions` | R2 files waiting to be deleted after an account deletion | `file_id`, `requested_at` | `application-admin` | `application-admin` | Low | Row removed after the file is. An owner retries with `retryFiles`. |
| `job_mailboxes` | Customer's connected Gmail: address and sealed refresh token. `can_send` is 1 only for one that was connected before `0063` | `candidate_id`, `address`, `encrypted_token`, `connected_at`, `disconnected_at`, `can_send` | `job-mailbox` | `job-mailbox`, `applydesk-autopilot`, `support-inbox`, `customer-file`, `pilot-operations` | Yes (token sealed with a key made out of `GRADHARBOUR_PORTAL_VAULT_KEY`, or with `GRADHARBOUR_JOB_MAILBOX_KEY` where that is set) | Revoked at Google on deletion, then row removed |
| `customer_addresses` | The two addresses beside the one of the account: the email for applications (on the CV and in forms) and the personal email (a copy of the reports, once it is confirmed) | `candidate_id`, `jobs_email` (unique), `personal_email`, `personal_proven_at`, `proof_hash`, `proof_until` | `job-inbox` | `job-inbox`, `agents`, `application-jobs`, `customer-links`, `forget`, `application-admin` (their file) | Yes | Account deletion |
| `job_inboxes` | The secret address a job mailbox forwards to, what was heard, and the helper in the mailbox. Of the address, the code and the key only hashes; the address and Google's link are also sealed with `GRADHARBOUR_PORTAL_VAULT_KEY` | `candidate_id`, `secret_hash`, `secret_enc`, `proven_from`, `heard_at`, `helper_key_hash` | `job-inbox`, `mailbox-helper` | `job-inbox`, `mailbox-helper`, `engine-staff` | Yes (sealed) | Account deletion. Google's link is shown for 24 hours |
| `job_inbox_ids` | Message-IDs that came in, hashed with the customer, so that the helper brings only what is missing | `id`, `candidate_id`, `heard_at` | `job-inbox` | `mailbox-helper` | No (hashes) | 5 days (`retention`), account deletion |
| `connect_links` | The link of the last connect email of a customer (`0063`). Of the link only the hash; it is made again out of the id of its email and our key when the email goes out | `candidate_id`, `token_hash`, `mail_id`, `asked_at`, `asked_by`, `opened_at`, `wrong_at`, `used_at`, `ended_at` | `connect-link` | `connect-link`, `job-inbox`, `engine-staff`, `application-admin` | No (hash) | 30 days after it was used or ended (`retention`), account deletion |
| `job_mailbox_states` | OAuth state for connecting the mailbox | `state_hash`, `candidate_id`, `verifier` | `job-mailbox` | `job-mailbox` | No | Deleted when used or after 15 minutes |
| `job_mail_events` | Classified replies read from the mailbox | `work_id`, `provider_id`, `category`, `received_at`, `subject` | `job-messages` | `job-messages`, `job-updates`, `application-service`, `customer-services`, `interviews`, `workflow` | Yes | `ON DELETE CASCADE` from `delegated_work` |
| `job_feedback` | Customer's thumbs on a role | `work_id`, `candidate_id`, `value` | `job-updates` | `application-*` | Yes | Account deletion |
| `availability_replies` | Pilot: interview availability replies | `work_id`, `candidate_id`, `availability`, `status` | `pilot-availability` | `pilot-availability`, `application-admin` | Yes | Account deletion |
| `vacancy_send_claims` | Stops sending twice for the same vacancy | `candidate_id`, `identity_key`, `work_id` | `application-jobs` | `application-jobs`, `pilot-identity` | Low | `ON DELETE CASCADE` from `delegated_work` |
| `recruiter_message_claims` | Stops handling one recruiter message twice | `candidate_id`, `message_id`, `work_id` | `job-messages` | `job-messages` | Low | `ON DELETE CASCADE` from `delegated_work` |
| `pilot_notice_deliveries` | Pilot: delivery records for notices | `mail_id`, `recipient`, `subject`, `sent_at` | `pilot-notices` | `pilot-notices` | Yes | `ON DELETE CASCADE` from `service_mail` |

## 8. Agent link

| Table | Purpose | Key columns | Written by | Read by | Personal data | Retention and deletion |
| --- | --- | --- | --- | --- | --- | --- |
| `agent_keys` | One row per agent key; only the SHA-256 is stored | `name`, `key_hash`, `scope` (`all`, or `scraper`: Scrape Studio only, no customer; `0047`), `created_by`, `revoked_at`, `last_seen_at`, `app_version` and `next_run_at` (what its last beat said, `0048`). For a teammate's computer (`0056`): `holder` (their email), `label`, `system` (`windows`, `mac`), `works` (`auto`, `asked`, `paused`), `problem_json` (what stops it now) | `agents`, `computers`, `engine-link` | `agents`, `computers`, `engine-staff`, `ops-alerts` | No | Revoked, not deleted |
| `agent_invites` | The line that adds a teammate's computer: good once, for 30 minutes. Ticket and key are stored only as SHA-256 | `id`, `ticket_hash`, `holder`, `system`, `made_at`, `expires_at`, `used_at`, `key_hash`, `label`, `app_version`, `name` (the key's name later), `allowed` (1, 0, or empty while an owner has not decided), `decided_at`, `decided_by`, `steps_json` (which step of adding it was finished when) and `stuck_json` (what stops it, or what it waits for; both `0067`) | `computers` | `computers`, `ops-alerts` | Yes (staff email) | Deleted 90 days after it ended; open ones go with the access of the person |
| `agent_leases` | A lease per customer and stage (`find`, `tailor`, `apply`, `track`; 60 to 3600 seconds) | `candidate_id`, `stage`, `agent`, `expires_at` | `agents` | `agents`, `customer-file` | No | Released by the agent or expires; deleted with the key's agent; account deletion |
| `agent_records` | Idempotency of synced records (32-hex key per record) | `key`, `candidate_id`, `kind`, `agent`, `result_id` | `agents` (dynamic table name) | `agents`, `customer-file` | Low | Account deletion |
| `agent_records_extra` | Same, for the record kinds added in `0023` | same | `agents` (dynamic) | `agents` | Low | Account deletion |
| `engine_settings` | A customer's own values for the tool, only what differs from the values for everybody (`crm_settings`, key `engine`). The list of all settings is in `server/engine-settings.mjs` | `candidate_id`, `settings_json` (flat, up to 8,000 characters), `version`, `updated_by`, `updated_at` | `engine-staff` | `agents`, `engine-staff` | Low (a note for the writer) | `ON DELETE CASCADE` from `candidates` |
| `engine_orders` | What the team asks the tool to do. One open order per customer, kind and role | `id`, `candidate_id`, `kind` (`run`, `find`, `cv`, `letter`, `open-check`, `score`, `edit`, `prepare`, `answers`), `match_id`, `note`, `state` (`waiting`, `taken`, `done`, `failed`, `cancelled`, `expired`), `asked_by`, `expires_at` (24 hours; `answers` a few minutes), `taken_by`, `lease_until` (15 minutes), `tries`, `run_id` | `engine-staff`, `engine-link` | `engine-link`, `engine-staff`, `agents` | Low | `ON DELETE CASCADE` from `candidates`. 90 days after they ended (`retention.mjs`) |
| `engine_runs` | One row per run of the tool, overwritten by each beat. One working run per customer | `id` (made by the tool), `candidate_id`, `agent`, `order_id`, `state` (`working`, `done`, `failed`, `stopped`), `step`, `done`, `total`, `note`, `steps_json`, `waits_json`, `settings_rev`, `started_at`, `beat_at`, `finished_at` | `engine-link` | `engine-link`, `engine-staff` | Low (short notes) | `ON DELETE CASCADE` from `candidates`. 90 days after they ended (`retention.mjs`) |
| `writer_rules` | The rules that the writer of a CV follows, one row for each text that was ever changed: what an owner published beside the draft of an admin. An empty `text`: the standard, which is a file of the tool | `kind` (`advert`, `cv`, `letter`, `words`), `text`, `number` (of the version in use), `draft`, `draft_by`, `draft_at`, `version` (for two people who save at once), `updated_by`, `updated_at` | `writer-rules` | `writer-rules`, `agents` | Staff email. A customer's name is refused | Kept |
| `writer_rules_versions` | Every text that counted, with who, when and what changed. A CV keeps the number in `ats_detail_json` (`writer`) | `kind`, `number`, `action` (`publish`, `again`, `standard`), `text`, `note`, `actor`, `at` | `writer-rules` | `writer-rules` | Staff email | Kept |
| `writer_texts` | The prompts that came later than `writer_rules` (`0070`): so far how questions in employers' forms are answered. The same columns, and a new kind needs no migration | `kind` (`form`), then as in `writer_rules` | `writer-rules` | `writer-rules`, `form-ai`, `window-link` | Staff email. A customer's name is refused | Kept |
| `writer_texts_versions` | Every text of `writer_texts` that counted, as in `writer_rules_versions` | as there | `writer-rules` | `writer-rules` | Staff email | Kept |
| `cv_templates` | Our own templates of a CV (`0064`): a name and a value for each setting of the look, for everybody or for one customer. Which one a customer uses is `resume.template` in `engine_settings`; the values reach the tool as finished settings. The order: standard, everybody, template, own single values (`engineMerge`) | `id` (`own-` and a UUID), `candidate_id` (empty: for everybody), `name`, `values_json`, `version`, `archived_at`, `created_by`, `updated_by` | `cv-templates` | `cv-templates`, `agents`, `engine-staff`, `crm-export` | Low (the name of a template, staff emails) | One of a customer: `ON DELETE CASCADE` and the deletion batch. One for everybody: kept |
| `customer_facts` | The facts a CV may use: the tool's draft and the text a team member confirmed. Only the confirmed text leaves the server | `candidate_id`, `draft_text`, `draft_cv_id`, `draft_at`, `confirmed_text`, `confirmed_cv_id`, `confirmed_by`, `confirmed_at`, `version` | `engine-link` (draft), `engine-staff` | `agents`, `engine-staff` | Yes (work history) | `ON DELETE CASCADE` from `candidates` |

| `cv_papers` | What stands beside a tailored CV (`0059`): the names, sizes and fingerprints of its cover letter as Word and PDF, its words line by line, the first things that would raise the score, and hints on weak lines. For the team only | `version_id`, `candidate_id`, `letter_docx_*`, `letter_pdf_*`, `source_text`, `gains_json`, `weak_json` | `cv-papers`, `agents` | `cv-panel`, `applydesk-autopilot`, `cv-papers` | Yes (the words of the CV) | `ON DELETE CASCADE` from `application_cv_versions` and `candidates`. A new letter text empties the letter columns |
| `engine_order_papers` | What an order says beyond its note, and an answer that is more than a sentence (`0059`) | `order_id`, `candidate_id`, `ask_json`, `answer_json` | `engine-staff`, `engine-papers` | `engine-papers` | Yes (the words of a CV) | Goes with its order (`ON DELETE CASCADE`), and from `candidates` |
| `interview_pages` | The page to prepare an interview, one for each role (`0059`). The customer sees it only while `shown_at` is set and the application is at the interview | `match_id`, `candidate_id`, `page_json`, `version`, `written_at`, `updated_by`, `updated_at`, `shown_by`, `shown_at` | `interview-pages` | `interview-pages`, `application-admin`, `customer-services`, `candidates` | Yes | `ON DELETE CASCADE` from `matches` and `candidates` |

`bulk` on `engine_orders` (`0059`) is 1 for one of many CVs that were asked for in one step: those count in the limit of the day.

Columns `0048` adds to older tables: `run_id` on `applydesk_runs`, `matches` and `application_cv_versions` (the run that wrote the row), `order_id` on `application_cv_versions` (a CV the team asked for, not counted against the daily limit), `eval_json` on `matches` (why a role fits, for the team only), `meeting_json` on `application_updates` (the interview an employer's message announces: `start`, `end`, `noEnd` when nobody said how long it takes, `timeZone`, `format`, `location`, `link`, `with`, `deadline`, and `state` as `confirmed`, `moved` or `cancelled`; `server/interviews.mjs` is the only place that says what the messages of an application mean together), and for the parts to come `candidate_id` and `match_id` on `staff_tasks` and `match_id` on `support_messages`. They are all empty for older rows.

## 9. ApplyJet autopilot

| Table | Purpose | Key columns | Written by | Read by | Personal data | Retention and deletion |
| --- | --- | --- | --- | --- | --- | --- |
| `applydesk_autopilot` | Per-customer switch: running (a customer with `started_at` and running 0 is paused, and the tool may not add anything for them), daily cap (default 12, range 1 to 20; the column default from 0032 is 8, so the code always writes it), the day a pause ends by itself (`paused_until`, `0058`; empty: a person starts it), the computer that is to work for them (`computer`, `0067`: the name of its key; empty: the first one that is free), old team-decides fields (no longer read), version | `candidate_id`, `running`, `computer`, `paused_until`, `daily_cap`, `team_decides`, `team_consent_at`, `team_confirmed_at`, `version` | `applydesk-autopilot`, `engine-staff` | `agents`, `engine-link`, `engine-staff`, `applydesk-autopilot`, `details-checklist` | Yes | Account deletion |
| `applydesk_queue` | The Apply queue: one row per role in a state | `match_id`, `candidate_id`, `state`, `reason`, `route`, `decided_by`, `taken_by`, `taken_at`, `task_id`, `state_at`, `assignee_email` and `due_on` (`0049`: the role's own person and the day it should be done); `reminded_at` is the reminder to the customer. While a role waits for the team, `reminded_at` and `escalated_at` are only marks for the Worker of `2396c5a` and older ones (RELEASE.md, To go back) | `applydesk-autopilot`, `agents`, `candidates`, `team-work` | `applydesk-autopilot`, `applydesk-cloud`, `automations` | Yes | Account deletion |
| `applydesk_runs` | One summary row per agent run for a customer (found, dropped, built, average ATS, errors) | `candidate_id`, `agent`, `found`, `built`, `avg_ats`, `errors_json` | `agents` | `applydesk-autopilot` | Low (counts and short reasons) | Account deletion |
| `applydesk_portal_accounts` | Vault: portal sign-in the customer gave the team. Password sealed with AES-GCM. `0036` adds the Connections fields. | `candidate_id`, `host`, `site` (`linkedin`, `indeed`, `glassdoor`, `irishjobs`, `jobs-ie`, `other`), `login_email`, `secret_enc`, `key_version`, `status` (`connected`, `needs-attention`), `attention_reason`, `attention_at`, `attention_by`, `last_revealed_at`, `last_revealed_by`, `received_at` | `applydesk-vault`, `applydesk-connections`, `applydesk-cloud` | `applydesk-vault`, `applydesk-connections`, `applydesk-autopilot`, `applydesk-cloud` | Yes (sensitive) | Staff can delete a row (audited). Reveal is audited. Account deletion removes all. |
| `applydesk_collect_links` | One-use links (48 h) a customer opens to send a login straight into the vault (`0036`). Only the token hash is stored. | `candidate_id`, `site`, `host`, `token_hash`, `created_by`, `expires_at`, `used_at`, `revoked_at`, `account_id` | `applydesk-connections` | `applydesk-connections` | Low (site and staff email) | A new link for the same site revokes the old one. Account deletion removes all. |
| `mail_drafts` | Customer emails that wait for a team member to approve them (`0039`): employer updates, ends soon, the fit check and intro call emails while an owner has them switched on, AI draft answers to support@ mail (`support-answer`) and customer email drafts made by automations (`automation`). Nothing is sent until a team member presses Send. | `source_key` (one draft per event), `kind`, `note` (`0041`: who or what made the draft, shown to the team only), `marketing`, `candidate_id`, `lead_id`, `to_email`, `subject`, `body`, `state` (`draft`, `sending`, `sent`, `discarded`, `failed`), `decided_by`, `decided_at`, `sent_at`, `last_error` | `customer-mail` | `customer-mail` | Yes (email text) | Sent and discarded drafts are deleted after 90 days. Account deletion removes all; a deleted fit check lead takes its drafts with it. |
| `applydesk_cloud_sessions` | Cloud apply sessions (branch, `0034`): state `opening`, `running`, `paused`, `review`, `manual`, `submitting`, `done`, `closed`, `failed` | `match_id`, `candidate_id`, `route`, `provider_session_id`, `state`, `approved_by`, `proof_key`, `closed_reason`, `code_tried_at` (`0068`: when software typed an emailed code into this session, once; never the code) | `applydesk-cloud` | `applydesk-cloud`, `application-admin` | Yes | The proof screenshot is removed first, then the rows, on account deletion |
| `form_questions` | What an employer's form asked and no saved answer said (`0068`), one row for each role and question. Open while `answer` is empty | `candidate_id`, `match_id`, `ask_key` (the same for the same question on another form), `question`, `kind` (`choice`, `choices`, `tick`, `consent`, `text`, `long`, `number`, `date`), `options_json`, `keep` (1: used for later forms too), `answer`, `answered_by` (a teammate, or `AI`), `answered_at` | `form-questions`, `form-ai` | `form-questions`, `applydesk-autopilot`, `team-work`, `application-admin` | Yes (answers about the customer; never a password, a code or a number of papers) | In the customer's data export; removed on account deletion |
| `window_forms` | The forms that stand open in the ApplyJet window on a computer of the team (`0069`), one row for each computer and form. Practice rows name nobody of ours; real rows hang on a role | `agent` and `form` (unique together), `practice`, `candidate_id`, `match_id`, `person`, `company`, `role` (practice only), `state`, `reason`, `note`, `asks_json`, `answers_json` (practice only; a real role uses `form_questions`), `state_at`, `told_at` (the alert), `seen_at` | `window-link` | `window-link`, `application-admin` | Yes (state and questions of a customer's form) | Practice after a day, a real one after a week without news; with the role; on account deletion |
| `window_looks` | Two browsers that want to see one form together (`0069`): the two connection addresses, for a minute | `form_id`, `asked_by`, `asked_at`, `offer`, `answer`, `refused` | `window-link` | `window-link` | Connection addresses of a teammate's device | Read once, else after a minute; not in the backup |
| `push_devices` | The phones, tablets and computers of teammates that get alerts (`0069`) | `email`, `endpoint` (an address at Apple, Google, Microsoft or Mozilla), `label`, `added_at`, `worked_at` | `push` | `push` | Yes (of a teammate) | When the person turns it off, or the maker says that it is gone |

## 10. Knowledge base, automations, WhatsApp

| Table | Purpose | Key columns | Written by | Read by | Personal data | Retention and deletion |
| --- | --- | --- | --- | --- | --- | --- |
| `kb_entries` | Knowledge base answers used by the team and the WhatsApp bot | `id`, `kind`, `topic`, `title`, `answer`, `published`, `state`, `version` | `knowledge` | `knowledge`, `whatsapp`, `workflow` | No | Archive and rollback by an owner |
| `kb_versions` | Version history of an entry | `entry_id`, `version`, `action`, `snapshot`, `actor` | `knowledge` | `knowledge`, `automations` | Staff email | Kept |
| `kb_meta` | Knowledge base metadata: `library` (the version) and `facts_ack` (the code facts an owner last reviewed) | `key`, `value` | `knowledge` | `knowledge` | No | Kept |
| `automation_rules` | Operations automations (event, filter, action) | `id`, `name`, `event`, `action`, `config`, `enabled`, `version` | `automations` | `automations` | Staff email | Deleted by an owner |
| `automation_runs` | Queue and log of rule runs | `rule_id`, `event_id`, `event_json`, `candidate_id`, `status`, `attempts`, `next_at` | `automations` | `automations` | Mixed | Finished runs deleted after 90 days (`AUTOMATION_KEEP_DAYS`); `ON DELETE CASCADE` from `candidates`; account deletion |
| `automation_keys` | Keys for outside tools (hash only). Not used since 30 December 2026 | `name`, `key_hash`, `permissions`, `revoked_at` | None | None | No | Stays |
| `automation_state` | Key and value scratch store; see section 13 | `key`, `value`, `updated_at` | `automations`, `applydesk-autopilot`, `details-checklist`, `application-admin` | same | Mixed (keys contain candidate ids) | Account deletion removes the keys about the customer (section 13) |
| `wa_chats` | WhatsApp conversations (by WhatsApp id) | `wa_id`, `name`, `state`, `assigned_to`, `opted_out`, `version` | `whatsapp` | `whatsapp`, `automations` | Yes | Account deletion and Erase in Contacts remove the chat with a phone number the person gave, unless somebody else gave that number too; one that opted out stays without its name and messages. A chat with no messages left is deleted 90 days after its last change; one that opted out stays without its name (`retention.mjs`) |
| `wa_messages` | WhatsApp messages | `chat_id`, `wa_message_id`, `direction`, `author`, `body`, `status`, `kb_entry` | `whatsapp` | `whatsapp` | Yes | `ON DELETE CASCADE` from `wa_chats`; deleted after 90 days (`retention.mjs`) |

## 11. Files in R2

One bucket, binding `BUCKET`, name `gradharbour-uploads`. All objects are private and are served only through the Worker.

| Key pattern | Holds | Written by | Removed by |
| --- | --- | --- | --- |
| `candidate-cvs/<cvId>` | A PDF: the customer's current CV, or a tailored CV (the id matches a row in `candidate_cvs` or `application_cv_versions`). PDF only, up to 5 MB. | `cvs.mjs`, `application-jobs.mjs` | `cvs.mjs` when replaced or deleted; `application-admin.mjs` through `service_file_deletions` on account deletion |
| `candidate-cv-docx/<cvId>` | The Word (.docx) copy of a tailored CV (the id matches a row in `application_cv_versions`, whose `docx_key` names it). Up to 2 MB. The cloud apply attaches it in place of the PDF. | `cvs.mjs` (`POST /api/agent/cv/:id/docx`) | `application-admin.mjs` through `service_file_deletions` on account deletion |
| `candidate-letters/<cvId>.docx`, `.pdf` | The cover letter of a tailored CV as files (`cv_papers` has their names). Up to 2 MB each. | `cv-papers.mjs` (`POST /api/agent/cv/:id/letter`) | `application-admin.mjs` with the CV files, on account deletion |
| `applydesk-proof/<candidateId>/<matchId>-<sessionId>.jpg` (`.png` from older sessions) | Proof screenshot of the filled form from a cloud session (branch) | `applydesk-cloud.mjs` | `application-admin.mjs` on account deletion (before the rows) |

R2 objects are not backed up (`docs/RELEASE.md`).

## 12. KV and cache

| Name | Holds | Life |
| --- | --- | --- |
| none | Log-in codes are read from the job mailbox when a team member asks and are kept nowhere (23 Dec 2026). The old KV namespace `APPLYDESK_CODES` is unbound and empty. | none |

## 13. `automation_state` key prefixes

`automation_state(key, value, updated_at)` is a general scratch store. Each key below is a marker or cursor. Account deletion removes every key whose part behind the first colon is, or begins with, the id of the customer, or of one of their roles, applications, paid services or application sessions. So a new key of that form needs no line in `application-admin.mjs`. Give a new key that form.

Automations engine (`automations.mjs`):

| Key | Use |
| --- | --- |
| `cursor:<event type>` | Where the last event scan stopped |
| `scan_next` | Which event type to read next |
| `cleanup_day` | Day the old runs were last pruned |
| `stuck_at` | When an automation last looked for steps that turned Stuck (once an hour) |
| `light:<stepId>` | Last status light (`step.light`) the Workflow view saw for each step, kept by `automations.mjs` |
| `scrape-studio`, `scrape-studio:list`, `scrape-studio:new:<kind> <name>` | When Scrape Studio last read (`scrape-studio.mjs`, `studio-run.mjs`), which version of the list of employers is in, and each field, language or board it sent that we do not know yet, from the day it came first. At most 200 names, nothing about a customer |

ApplyJet (`applydesk-autopilot.mjs`, `details-checklist.mjs`):

| Key | Use | Removed on account deletion |
| --- | --- | --- |
| `details-tick:<candidateId>:<item>` | A ticked item of the details checklist | Yes |
| `mailbox-silent:<candidateId>` | The lead was told that this job mailbox is silent. Goes with the next mail | Yes |
| `google-connections` | How many people ever connected a Gmail, for Google's limit of 100. A number and no names | No |
| `connect-self:<candidateId>`, `connect-task:<candidateId>:<why>` | How far the connect email that goes out by itself is for this customer (`step` 1 sent, 2 reminded, 3 a person has it; `next`: when to look again), and that its one task was made | Yes |
| `mailbox-ended:<candidateId>` | The team pressed "Disconnect" for the mailbox connected at this time, so nobody is asked to connect it again. With ` customer` behind the time the customer pressed it on the dashboard, and gets one email about it, not one a day | Yes |
| `job-inbox-on`, `job-inbox-unknown` | When the first mail came to a `jobs+` address, and how many came to one that does not exist | No |
| `engine-settings:<computer>` | Which settings of our list this computer's ApplyJet does not know yet, and which it has that are not in our list (`engine-link.mjs`). Names of settings only | No |
| `details-ask:<candidateId>:<Dublin date>` | Marker so the "open items" email goes once a day | Yes |
| `account-access:<candidateId>` | Old consent `gradharbour-account-access-v1`. Nothing writes or reads it since 23 Dec 2026; account deletion still removes it | Yes |
| `applydesk-open:<matchId>` | Team saw the posting still open (valid 24 hours) | Yes |
| `push-key` | The key pair that signs the alerts on phones; its private half is sealed with a server secret | No |
| `applydesk-proof:<matchId>` | Proof of applying (confirmation number or screen seen) | Yes |
| `applydesk-try:<matchId>:<state_at>` | How often the reminder to a customer failed, for one time in a state | Yes. Also cleared when it is sent or given up |
| `applydesk-remind-at`, `applydesk-remind-try`, `applydesk-remind-look`, `applydesk-remind-marked` | When the team's reminder about all waiting roles last went, how often it failed since, when the waiting roles were last marked for going back, and the last look that found nothing to say | No (no customer data) |
| `applydesk-run-fail:<candidateId>` | Three failed runs in a row were told to the owner; gone after a clean run | Yes |
| `applydesk-mail:<candidateId>` | Mail tick state for the customer's mailbox | Yes |
| `applydesk-mail-cursor:<candidateId>` | The job mailbox was read to its end up to this time | Yes |
| `applydesk-mail-pass:<candidateId>` | Where a reading of the mailbox that took more than one run goes on | Yes |
| `applydesk-unread:<candidateId>` | The lead was told that the mailbox could not be read for a day. Removed when it is read again | Yes |
| `applydesk-mbox:<candidateId>`, `applydesk-mbox-try:<candidateId>:<...>`, `applydesk-mbox-task:<candidateId>:<...>` | Mailbox health markers | Yes |
| `applydesk-weekly:<candidateId>`, `applydesk-weekly-try:<candidateId>:<...>` | Markers of the ApplyJet weekly email, which was removed on 23 Dec 2026. Nothing writes them any more | Yes |
| `applydesk-pause-mail:<candidateId>` | The email "paused" waits: it goes out when the pause has lasted 10 minutes | Yes |
| `applydesk-start-mail:<candidateId>` | The email "started" waits after a start in Control: the 5-minute job sends it | Yes |
| `applydesk-seen:<hash>` | A mail message already handled (hash of candidate and message id) | No (hash only) |
| `applydesk-reply:<applicationId>` | Old rows: a reply task was created. Nothing writes them since `employer_mails` (`0060`) | Yes |
| `outreach-stop:<candidateId>` | This job mailbox sends no HR emails until somebody presses "Send again", with the reason | Yes |
| `outreach-stopped:<candidateId>:<day>`, `outreach-wrong:<candidateId>:<day>`, `outreach-bounces:<day>`, `outreach-data:<mailId>` | The task about it was made | Yes, but for the last two |
| `applydesk-follow:<applicationId>` | The follow-up task of the last silence of this employer was made at this time | Yes |
| `applydesk-code-ask:<matchId>:<state_at>` | Old rows: the email asking the customer for a code was sent. Nothing writes them since 23 Dec 2026 | Yes |
| `applydesk-digest-at`, `applydesk-digest-seen` | When the hourly needs-a-person digest last went and what it listed. One of each for every person, with `:<staff email>` at the end | No (no customer data) |
| `computer-mail:<computer>`, `computer-mail:<staff email>` | When the email went out that this computer is not connected or needs its person, and the first steps to a teammate (`computers.mjs`). `computer-mail-try:` counts the failed tries | No (no customer data) |
| `work-day:<Irish date>:<staff email>` | The morning email of that day for this teammate: the number of tries, then `sent` | No (no customer data) |
| `applydesk_mail_at` | Global key: when the last hourly follow-up run finished (the follow-up task for Applied roles with no update and no follow-up date) | No |
| `jobs-fill:<candidateId>` | How far the jobs found were compared with this customer (`job-fits.mjs`): the last job, and what of the customer it was compared with. A change of their roles or places starts again | Yes |

Names that look like keys but are not stored here: `applydesk-switch:`, `applydesk-ask:`, `applydesk-ask-reminder:`, `applydesk-remind:`, `applydesk-digest:` and `applydesk-cloud:` are idempotency keys passed to the mail sender (`serviceMailSend`, `applydeskTeamMail`). Where the mail sender stores them is unclear.

Founder digest and refund checks (`founder-ops.mjs`):

| Key | Use | Removed on account deletion |
| --- | --- | --- |
| `founder-day:<Irish date>` | The hourly cron claimed the founder run for that day (daily digest, Monday weekly report, refund checks) | No (no customer data) |
| `refund-check:<service id>` | An ended Application Support period was checked once: `task` (a Refund check task was made) or `interviews:<n>` | Yes |

## 14. Export and deletion

| Path | Who | What it does |
| --- | --- | --- |
| `GET /api/application-service/export` | The customer | Returns `GradHarbour-account.json`: profile, preferences, links, consent history, form draft, CVs, matches, decisions, engine work, applications, updates, mail events, the team's notes on applications (`applicationNotes`, without who wrote them), feedback, availability replies, mailbox address and dates, when a connect email was asked for, opened, used and ended (`connectEmail`, without the link), services, deliverables, sessions, support messages, the confirmed facts a CV may use (`facts`), since when Application Support works for them, what they allowed and the daily limit (`applicationSupport`), and website forms matched by email. The file has no setting of the tool and no draft of the facts. The scores that were in it before are in it: the ATS score of each CV with its missing keywords, the average score of a run and the score of a fit check. An evaluation of a person is their data, so only a founder can decide to take one out. Left out: password hash, session and mailbox tokens, staff-only notes, the note for the writer, the teammate responsible, the person of a message and who recorded an application, the notes on a role in the Apply queue, the text of an advert, what an employer offers as the team wrote it down, what the team asked the tool, the steps of its runs, the jobs that were only suggested to the team (`job_fits`), and how well a role fits (it was never in the file). |
| `POST /api/application-service/deletion` (`{confirm:true}`) | The customer | Sets the service to `withdrawn` and adds a row to `service_deletion_requests`. Nothing is deleted yet. |
| `POST /api/staff/application-service/deletion` (`{candidateId}`) | Owner only (`service-control`) | `serviceApproveDeletion`. Refuses with 409 while a role is `checking` or the run lease is held. Revokes the Google mailbox grant, removes proof screenshots from R2 (stops if one fails), then deletes in one batch (below), then removes the CV files from R2. `{retryFiles:true}` retries file removal. |
| `POST /api/staff/cv-cleanup` | `service-control` | Retries R2 removal of replaced CV files |
| `publicCleanup` (daily 08:00 UTC) | Cron | Retention for website records: messages 90 days; fit check and CV check leads 12 months after last update unless converted; past free calls 12 months; rate limit rows; unassigned inbound mail 90 days |

The batch in `serviceApproveDeletion` removes, for the customer: Contacts people, their merged duplicates and activities (and records a hashed email in `crm_suppressions`); sign-in rows (`account_sessions`, `account_passwords`, `account_password_failures`, `account_email_codes`); every `automation_state` key about them (section 13); `outreach_mails` that were not sent (sent ones are emptied and stay without the customer); `application_updates`, `application_status_events`, `applications`, `match_decision_events`, `application_cv_versions`, `support_replies`, `early_access_signups`; `role_adverts` of their roles; then every row by `candidate_id` in `role_notes`, `employer_mails`, `job_inbox_ids`, `job_inboxes`, `customer_addresses`, `job_fits`, `interview_pages`, `cv_papers`, `engine_order_papers`, `engine_orders`, `engine_runs`, `engine_settings`, `customer_facts`, `hiring_contact_sends`, `window_forms`, `form_questions`, `applydesk_form_entries`, `applydesk_cloud_sessions`, `applydesk_portal_accounts`, `applydesk_queue`, `applydesk_runs`, `applydesk_autopilot`, `candidate_links`, `customer_services`, `agent_leases`, `agent_records`, `agent_records_extra`, `service_deliverables`, `job_mailbox_states`, `connect_links`, `job_mailboxes`, `onboarding_drafts`, `job_feedback`, `availability_replies`, `service_mail`, `delegated_work`, `application_permission_events`, `application_permissions`, `service_deletion_requests`, `candidate_search_preferences`, `candidate_profiles`, `candidate_cvs`, `cv_cleanup`, `support_messages`, `matches`, `automation_runs`, `inbound_mail`; and finally `candidates`. The activity log keeps what happened and who on the team did it, with the customer's identity and the numbers of their roles, applications and CVs replaced. `staff_tasks` keep their row, without `candidate_id` and `match_id`.

`server/check-application-service.mjs` fills every table that can hold a customer, deletes the customer and looks through every column of every table. A new table with a column for a customer, a role, an application or an address fails there until it has a line in the check, and until the deletion clears it.

It also removes what the person sent without an account, found by the account's email, the addresses the team merged into it in Contacts and the phone numbers they gave: `public_enquiries`, `funnel_leads`, `intro_calls`, `booking_mail`, `inbound_mail`, `early_access_signups`, `crm_jobs` and `pilot_notice_deliveries` to them, `wa_chats` and `wa_messages`.

What the team wrote stays, without the person: `staff_tasks`, `staff_task_comments`, `staff_projects`, `crm_deals`, the notes in `crm_activities` on a deal, a company or another person, and what the team wrote for the tool about another customer (`engine_orders`, and the note for the writer in `engine_settings`). `forgetTexts` puts "a deleted customer" in place of their email (in any case) and of the names they used in their account, their application form, Contacts and the website forms. The email goes from every text. A text that is about them, or that holds their email, loses every name they used. From any other text only the full name goes, and only when nobody else has it. Whole words only, so a customer called Ana does not change "Analyst", and Ann Kelly does not change "Mary Ann Kelly". `crm_companies` is not changed.

`DELETE /api/staff/crm/people/:id` (`recErase`, owners, Erase in Contacts) does the same for a contact without an account, with "a deleted contact" and one difference: a contact's name stays in a text that is not about them. It answers 409 for a customer.

Both use `server/forget.mjs`, which decides what is this person's and what may be somebody else's. `forgetElsewhere` holds the one list of what goes outside Contacts and the account, so a new table with an address in it belongs there. `forgetCalls` answers 409 while a call of theirs is still to come, or is still being taken out of the calendar. A list in `crm_lists` is never changed, because it may find other people too. Both ways answer `textsLeft` (how many texts still hold their full name) and `stays`, a list of what the page says to the owner: `chat` (their WhatsApp chat, because somebody else gave the same number), `calendar` (the team's Google Calendar may still hold a call with them), `lists` (a list saved in Contacts holds their full name or address), `name` (they are known by one name only, which stays in texts that are not about them and is not counted), `list` (their address on the do-not-contact list of Hiring contacts), `inbox` (their address is the inbox of a company there, which stays without a name) and `shared` (somebody who stays uses one of their addresses too: it is the job mailbox of another customer, or drafts or emails with it are filed under one).

## 15. Migration history

| Migration | Adds |
| --- | --- |
| `0000_hirebridge_portal` | `candidates`, `candidate_profiles`, `candidate_cvs`, `cv_cleanup`, `matches`, `applications`, `support_messages`, `early_access_signups` |
| `0001_gradharbour_launch` | `signup_rate_limits`, `staff_activity`, `support_replies` |
| `0002` to `0005` | `public_enquiries`, enquiry status, `booking_mail`, `booking_access` |
| `0006` to `0008` | Customer tracking (`application_cv_versions`, `application_status_events`), `match_decision_events`, `candidate_search_preferences` |
| `0009` to `0012` | Application engine and pilot: `application_permissions`, `delegated_work`, `service_*`, `job_*`, `availability_replies`, claims, `pilot_notice_deliveries`, `onboarding_drafts` |
| `0013`, `0020`, `0021` | Sign-in: `account_login_attempts`, `account_sessions`; `account_email_codes`; `account_passwords`, `account_password_failures` |
| `0014`, `0016` | `funnel_leads`, `intro_calls`; `funnel_events` |
| `0015` | `customer_services` is added in `0025`; `0015` adds `service_deliverables` and the `candidate_id` column of `intro_calls` |
| `0017` | Staff roles (`booking_access.role`) |
| `0018` | Agent link: `agent_keys`, `agent_leases`, `agent_records`; unique email on `candidates` |
| `0019` | Activity log columns |
| `0022` | Operations CRM: `crm_settings`, `crm_jobs`, `crm_daily_counts`, `staff_projects`, `staff_tasks`, `staff_task_comments` |
| `0023` | ApplyJet detail: `agent_records_extra` |
| `0024` | `candidate_links`, `application_updates` |
| `0025` | `customer_services` |
| `0026`, `0027` | Knowledge base; automations |
| `0028`, `0029`, `0030`, `0031` | `customer_setups`; Contacts (`crm_*`); `mail_held_counts`; WhatsApp |
| `0032` | Autopilot: `applydesk_autopilot`, `applydesk_queue`, `applydesk_runs`, `applydesk_portal_accounts` (live) |
| `0033` | `inbound_mail` (branch only) |
| `0034` | `applydesk_cloud_sessions` (branch only) |
| `0035` | Word copy of a tailored CV: `docx_key`, `docx_filename`, `docx_bytes`, `docx_sha256` on `application_cv_versions` (add-only) |
| `0036` | ApplyJet Connections: `site`, `status`, `attention_*`, `last_revealed_by`, `received_at` on `applydesk_portal_accounts`; new `applydesk_collect_links` (add-only) |
| `0037` | Operations alerts and backups: `ops_alerts`, `ops_runs`, `ops_error_counts`, `ops_backup_files` |
| `0038` | Cover letter text per tailored CV: `cover_letter_text` on `application_cv_versions` (add-only) |
| `0039` | New `mail_drafts` (add-only): customer emails waiting for a team member's approval |
| `0040` | AI and cloud use per Irish day: `ops_usage` (add-only) |
| `0041` | `mail_drafts.note` (add-only): a team-only note on a draft (AI draft answers, automation drafts) |
| `0042` | Job sources and form answers: `source` and `decline_reason` on `matches`, new table `applydesk_form_entries` (what the cloud browser typed in each form, never a secret) (add-only) |
| `0043` | Hiring contacts (job engine v2, P4): new `hiring_contacts`, `hiring_contact_optouts` (the do-not-contact list, kept forever) and `hiring_contact_sends` (one message per contact per role, marked by hand) (add-only) |
| `0047` | Scrape Studio: new `job_finds` and `scrape_requests`, `scope` on `agent_keys`, an index on `matches.url` (add-only) |
| `0048` | The tool's beats, orders, settings and facts: new `engine_settings`, `engine_orders`, `engine_runs` and `customer_facts`, the columns listed in section 8, and indexes for the queries that ran through whole tables (add-only) |
| `0049` | Who does what ([OPERATIONS.md](OPERATIONS.md), Team work): `lead_email` on `candidates`, `assignee_email` on `applydesk_queue`, `support_messages`, `public_enquiries` and `intro_calls`, `due_on` on `applydesk_queue`, `recorded_by` on `applications`, new `staff_people`, and indexes for the lists (add-only) |
| `0050` | Jobs found reach each customer's list: new `job_fits`; searches in full, repeating and with progress on `scrape_requests`; level, languages and sponsorship on `job_finds` (add-only) |
| `0051` | The list of runs in Control: two indexes, on `applydesk_runs` and `engine_runs` (add-only) |
| `0052` | The order of the menu of Operations: `menu` on `staff_people` (add-only) |
| `0053` | Timelines of the team: new `role_notes` with two triggers that keep a note that is written over, new `role_adverts`, `offer_terms` and `offer_until` on `applications` with an index, and two triggers that finish the task to answer an offer (`offer_answered`, `offer_gone`) (add-only) |
| `0060` | What an employer's email said and what followed from it: new `employer_mails` (add-only) |
| `0061` | HR emails: new `outreach_rounds` and `outreach_mails`, new columns on `hiring_contacts`, and `outreach_json` on `applydesk_autopilot` (on or off, their written yes, best result, present employer, companies left out) (add-only). After it nothing is sent: an owner allows it, and a person starts a round |
| `0062` | The customer's two addresses and the job mailbox read in the cloud: new `customer_addresses`, `job_inboxes`, `job_inbox_ids` (add-only) |
| `0063` | A Gmail connected by a button in an email: new `connect_links`, `can_send` on `job_mailboxes` (1 for those that exist, 0 for new ones), and the count `google-connections` starts with the mailboxes that were there (add-only) |
| `0064` | The templates of a CV: new `cv_templates`, and `made_json` on `application_cv_versions` (add-only). An older Worker does not know a template of ours and takes the values for everybody |
| `0065` | The files of a tailored CV were opened and have no trace of a program: `files_checked` on `application_cv_versions` (1 checked, 0 not; add-only) |
| `0066` | The animal a teammate chose as their picture in Operations: `animal` on `staff_people` (add-only) |
| `0067` | Adding a computer is seen step by step: `steps_json` and `stuck_json` on `agent_invites`. The computer chosen for a customer: `computer` on `applydesk_autopilot` (add-only). An older Worker does not know it and gives the customer to any computer |
| `0068` | What a form asks and no saved answer says: new `form_questions`, and `code_tried_at` on `applydesk_cloud_sessions` (add-only). An older Worker does not read it: the role waits in Needs a person with the questions in its note |
| `0069` | The ApplyJet window and Operations: new `window_forms`, `window_looks`, `push_devices` (add-only). An older Worker does not know them: the window works by itself and says that Operations does not see it |
| `0070` | More prompts that the team can change: new `writer_texts` and `writer_texts_versions` (add-only). An older Worker does not know them, and forms are answered by the standard text of the program |
| `0071` | Scrape Studio runs inside: new `scrape_sources`, `jobs_json` on `scrape_requests`, an index on `job_finds.studio_id` (add-only). An older Worker does not know them, and requests wait |
| `0072` | The job search: on `job_finds` the countries, the way of working, the kind of contract, the first day and the day it was posted again, the languages in groups and the pay as numbers; new `job_searches` (add-only). An older Worker leaves the new columns empty |
| `0055` | The access Applications: `access` on `booking_access` (empty or `applications`), and a trigger that empties it when the row becomes `admin` (add-only) |
| `0054` | The board of the assigned work, and the bell: `given_by` on `applydesk_queue`, `support_messages`, `public_enquiries`, `intro_calls`, `wa_chats` and `staff_tasks` (who gave it to the person who has it), `done_by` on `staff_tasks`, `done_at` and `done_by` on `intro_calls`, `followed_up_at` and `followed_up_by` on `applications`, new `staff_notices` with the triggers `notice_*` that write its lines, and indexes, one of them over the log lines about one piece of work (add-only) |
| `0058` | Pause until a day: `paused_until` on `applydesk_autopilot`, with an index on the rows that have one (add-only). An older Worker does not know the day and leaves it when it starts or pauses somebody. So after going back to one, and before this one goes live again, look at the customers with a day, then: `UPDATE applydesk_autopilot SET paused_until = NULL WHERE paused_until IS NOT NULL AND (running = 1 OR updated_at >= '<when the older one went live>')`, else a customer who was paused for good starts again on the old day |
| `0059` | The window of a CV: new `cv_papers`, `engine_order_papers` and `interview_pages`, and `bulk` on `engine_orders` (add-only) |
| `0057` | The writer's rules: new `writer_rules` and `writer_rules_versions`; `more_json` on `job_finds`, what Scrape Studio says that we do not know yet (add-only) |
| `0056` | The team's computers: `holder`, `label`, `system`, `works` and `problem_json` on `agent_keys`, new `agent_invites` (add-only) |

The assignment of a few tables to a migration in this list is approximate where one migration also altered older tables. The authoritative source is the SQL in `drizzle/`.
