# The data map

<!-- Written by scripts/data-map.mjs. Change the words in docs/data-map.json, never here. -->

What GradHarbour stores: every table and column of the database, every stored file, and the settings that stand under a name. It is written for people and for AI helpers who have to understand the data without reading the code.

State: 131 tables with 1,461 columns, after the migration `0085_form_pressed`.

## How to read this page

- The tables stand in groups. Pick the group that fits your question, then the table. Every name is a link.
- Every table says what it holds, what one row is, whether it has personal data, how long it is kept and what removes it, and where Operations > Database shows it.
- **Personal data**: `yes` is a name, an address, a phone number or the words of a person. `some` is only a number or a team address that leads to a person. `no` is nothing about a person.
- **Must be filled** comes from the database: `yes` means that a row without it is refused. A code behind it is what stands there when nobody says anything.
- Codes stand in this type: `active`. The site saves the code, and the pages show words for it. A code that is not listed here is refused by the database, or is not written by any code.
- **Points to** names the table and column where the same number stands.
- To change the words, edit `docs/data-map.json` and run `node scripts/data-map.mjs`. A migration needs its lines there too: `server/check-data-map.mjs` says which ones.

## Groups

- **People** (25). Customers and their form, leads, calls, contacts, companies, and the people who hire. [candidates](#candidates), [candidate_profiles](#candidate_profiles), [candidate_search_preferences](#candidate_search_preferences), [candidate_links](#candidate_links), [customer_addresses](#customer_addresses), [customer_facts](#customer_facts), [customer_setups](#customer_setups), [onboarding_drafts](#onboarding_drafts), [application_permissions](#application_permissions), [application_permission_events](#application_permission_events), [service_deletion_requests](#service_deletion_requests), [funnel_leads](#funnel_leads), [intro_calls](#intro_calls), [early_access_signups](#early_access_signups), [crm_people](#crm_people), [crm_companies](#crm_companies), [crm_activities](#crm_activities), [crm_deals](#crm_deals), [crm_lists](#crm_lists), [crm_imports](#crm_imports), [crm_suppressions](#crm_suppressions), [linkedin_people](#linkedin_people), [hiring_contacts](#hiring_contacts), [hiring_contact_optouts](#hiring_contact_optouts), [hiring_contact_sends](#hiring_contact_sends)
- **Messages** (7). What people write to us, and what we answered: the website, the customer page, the support mailbox, WhatsApp, and employers. [public_enquiries](#public_enquiries), [support_messages](#support_messages), [support_replies](#support_replies), [inbound_mail](#inbound_mail), [wa_chats](#wa_chats), [wa_messages](#wa_messages), [employer_mails](#employer_mails)
- **Emails** (14). What the site sends, and the mailboxes customers connected. [mail_drafts](#mail_drafts), [mailings](#mailings), [mailing_sends](#mailing_sends), [service_mail](#service_mail), [booking_mail](#booking_mail), [outreach_mails](#outreach_mails), [outreach_rounds](#outreach_rounds), [crm_jobs](#crm_jobs), [mail_held_counts](#mail_held_counts), [job_mailboxes](#job_mailboxes), [job_mailbox_states](#job_mailbox_states), [job_inboxes](#job_inboxes), [job_inbox_ids](#job_inbox_ids), [connect_links](#connect_links)
- **Jobs** (14). Jobs that were found, the roles chosen for a customer, and what became of every application. [matches](#matches), [match_decision_events](#match_decision_events), [applications](#applications), [application_status_events](#application_status_events), [application_updates](#application_updates), [role_adverts](#role_adverts), [role_notes](#role_notes), [interview_pages](#interview_pages), [form_questions](#form_questions), [job_finds](#job_finds), [job_fits](#job_fits), [job_searches](#job_searches), [scrape_requests](#scrape_requests), [scrape_sources](#scrape_sources)
- **Files** (6). The CVs and letters. The files themselves stand in the file store, here is what is known about them. [candidate_cvs](#candidate_cvs), [application_cv_versions](#application_cv_versions), [cv_papers](#cv_papers), [cv_templates](#cv_templates), [cv_cleanup](#cv_cleanup), [service_file_deletions](#service_file_deletions)
- **Team** (9). Who works here, their tasks and notices, and the log of everything that was done. [staff_tasks](#staff_tasks), [staff_task_comments](#staff_task_comments), [staff_projects](#staff_projects), [staff_activity](#staff_activity), [staff_people](#staff_people), [staff_notices](#staff_notices), [push_devices](#push_devices), [staff_alerts](#staff_alerts), [booking_access](#booking_access)
- **Log-in** (5). Who is logged in, and the passwords. [account_sessions](#account_sessions), [account_login_attempts](#account_login_attempts), [account_email_codes](#account_email_codes), [account_passwords](#account_passwords), [account_password_failures](#account_password_failures)
- **Services** (3). What a customer bought, and what we owe them for it. [customer_services](#customer_services), [service_deliverables](#service_deliverables), [linkedin_work](#linkedin_work)
- **ApplyJet** (24). The work of applying: the queue of the team, the computers and agents that help, and the rules they follow. [applydesk_queue](#applydesk_queue), [applydesk_autopilot](#applydesk_autopilot), [applydesk_cloud_sessions](#applydesk_cloud_sessions), [applydesk_form_entries](#applydesk_form_entries), [applydesk_portal_accounts](#applydesk_portal_accounts), [customer_vaults](#customer_vaults), [applydesk_collect_links](#applydesk_collect_links), [applydesk_runs](#applydesk_runs), [agent_keys](#agent_keys), [agent_invites](#agent_invites), [agent_leases](#agent_leases), [agent_records](#agent_records), [agent_records_extra](#agent_records_extra), [engine_settings](#engine_settings), [engine_orders](#engine_orders), [engine_order_papers](#engine_order_papers), [engine_runs](#engine_runs), [window_forms](#window_forms), [window_looks](#window_looks), [app_wishes](#app_wishes), [writer_rules](#writer_rules), [writer_rules_versions](#writer_rules_versions), [writer_texts](#writer_texts), [writer_texts_versions](#writer_texts_versions)
- **Settings** (8). What an owner can change without a programmer: settings, automations, and the library of answers. [crm_settings](#crm_settings), [automation_rules](#automation_rules), [automation_runs](#automation_runs), [automation_state](#automation_state), [automation_keys](#automation_keys), [kb_entries](#kb_entries), [kb_versions](#kb_versions), [kb_meta](#kb_meta)
- **Running the site** (9). Alerts, backups, counts and the switches of the site itself. [ops_alerts](#ops_alerts), [ops_runs](#ops_runs), [ops_error_counts](#ops_error_counts), [ops_usage](#ops_usage), [ops_backup_files](#ops_backup_files), [service_control](#service_control), [funnel_events](#funnel_events), [crm_daily_counts](#crm_daily_counts), [signup_rate_limits](#signup_rate_limits)
- **Older application service** (7). Tables of the first way of applying, from before ApplyJet. Some are still used, others only keep what happened then. [delegated_work](#delegated_work), [job_feedback](#job_feedback), [job_mail_events](#job_mail_events), [availability_replies](#availability_replies), [vacancy_send_claims](#vacancy_send_claims), [recruiter_message_claims](#recruiter_message_claims), [pilot_notice_deliveries](#pilot_notice_deliveries)

## The way of a role

From the customer to the answer of the employer. The name on an arrow is the column that holds the number of the box before it.

```mermaid
flowchart LR
  candidates["Customer<br/>candidates"]
  matches["Role<br/>matches"]
  application_cv_versions["CV for the role<br/>application_cv_versions"]
  applications["Application<br/>applications"]
  application_updates["Answer<br/>application_updates"]
  candidates -->|candidate_id| matches
  matches -->|match_id| application_cv_versions
  application_cv_versions -->|cv_version_id| applications
  applications -->|application_id| application_updates
```

## Rules that hold in every table

| What | How it is written |
| --- | --- |
| id | The number of a row: random text the site makes (a UUID). It says nothing about the row. Where a table counts 1, 2, 3 instead, its id is an integer. |
| candidate_id | The number of a customer (candidates.id). A table with this column holds something of that customer, and loses it when the account is deleted. |
| The number of a customer | google: and a hash of their Google account, email: and a hash of their address, or gh- and a random number when the team made the account. |
| _at | A moment as text in UTC, such as 2026-12-30T09:15:00.000Z. Sorted as text it is sorted by time. |
| _on, day | A day as text, such as 2026-12-30. Today is the day in Dublin. |
| yes and no | 1 is yes, 0 is no. |
| Money | Euro cents as a whole number where the name ends in _cents. What a customer wants to earn is in whole euro for a year. The pay of a job that was found has its own currency (pay_money) and time (pay_per). |
| _json | JSON as text. The line of the column says what the list or object holds. |
| _by | Who did it: the email of a teammate, customer, agent: and a name, or a word for a part of the site such as automation or website. |
| _hash | A sum that works one way only (SHA-256). It shows that two things are the same, and what went in cannot be read out of it. |
| _enc, encrypted_ | Encrypted with a key that is not in the database. Only the site itself can open it. |
| version, revision | Goes up by 1 at every save. Who saves has to name the one they saw, so two people never save over each other. |
| lease_id, lease_until | Who works on the row now, and until when. After that time somebody else may take it. So nothing is done twice, and nothing is stuck. |
| assignee_email, given_by | The teammate who has the work, and the one who gave it. Empty: it is with the teammate who looks after the customer (candidates.lead_email). |
| shelf | What the Database page did with the row: empty is in use, archived is put away, deleted is in the bin for 30 days. The lists of the team leave out both. A customer still sees what was archived of their own. |
| Empty | NULL: not known, not set, or it does not apply. In a column that must be filled an empty text says the same. |
| Email addresses | Compared without looking at capitals. Most tables save them in small letters. |
| After a deletion | The activity log keeps its lines and writes deleted-account where the customer stood. Notes and tasks of the team lose the name. |

## People: the tables

### candidates

Everybody with an account. Who has, or had, a paid service (customer_services) is a customer. The name is not here: it stands in the profile (candidate_profiles, else profile_json).

- One row: one account.
- Personal data: yes.
- Kept: Until the account is deleted. For a customer an owner does that, after a request or on the Database page. An account that never had a service goes on its day (service_deletion_requests). Everything that hangs on it goes too.
- On the Database page: Customers, Accounts without a service.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the customer. Other tables call it candidate_id. The rules say how it is made. |
| `email` | text | yes | The address the customer signs in with. No two accounts have the same one, whatever the capitals. |
| `created_at` | text | yes | When the account was made. |
| `lead_email` | text | no | The teammate who looks after this customer. Work without a teammate of its own counts as theirs. Empty: nobody yet. |
| `used_on` | text | no | The day somebody last opened the dashboard of this account. Where it is empty, the nightly look writes the day they last did something, else the day they signed up. |
| `standing` | text | no | What was decided about an account that never had a service. Empty: nobody decided anything yet, or it is a customer. <br>`kept`: A teammate looked at it, and it stays.<br>`churned`: It is gone for now: in no list and no number of the daily work, and without automatic emails. Nothing of it is lost, and logging in brings it back. |
| `standing_at` | text | no | When standing was set. |
| `standing_by` | text | no | Who set standing: the email of the teammate, or self when the person pressed “Leave for now” in their dashboard. |
| `tips` | text | no | What they answered in their dashboard to “Career tips and offers by email?”. Empty: not answered. Whether they may get one stands in crm_people.consent, whatever way they said it. <br>`yes`: They want them.<br>`no`: They do not want them, or took their yes back. |
| `tips_at` | text | no | When they said it. |

### candidate_profiles

The main answers of the customer’s form as columns, so that lists and searches can read them. A copy: the full form is profile_json in onboarding_drafts or application_permissions.

- One row: one customer who saved the form.
- Personal data: yes.
- Kept: As long as the account. When the account is deleted, this goes too.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `candidate_id` | text, key | yes | The customer. Points to [candidates](#candidates).id. |
| `name` | text | yes | The full name. |
| `location` | text | yes | The places where they want to work. |
| `education_level` | text | yes | Their highest degree in words: Diploma, Bachelor’s, Master’s, Doctorate or Other. |
| `target_roles` | text | yes | The job titles they are looking for. |
| `skills` | text | yes | Their skills, as they typed them. |
| `employment_preferences` | text | yes | Not filled any more: new rows get an empty text. Answers from the older form are still shown. |
| `updated_at` | text | yes | When it was last copied from the form. |

### candidate_search_preferences

What kind of job a customer wants and until when they may work: more answers of the form as columns, and the weekly goal the team set.

- One row: one customer.
- Personal data: yes.
- Kept: As long as the account. When the account is deleted, this goes too.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `candidate_id` | text, key | yes | The customer. Points to [candidates](#candidates).id. |
| `role_family` | text | yes, else empty | The field of work from the older form. Not filled any more, still shown where it is there. |
| `seniority` | text | yes, else empty | The level of the jobs they want. <br>empty: Not said.<br>`entry`: First job.<br>`mid`: Some years of work.<br>`senior`: Senior.<br>`lead`: Leads others. |
| `minimum_annual_pay` | integer | no | The least they want to earn, in whole units of the currency for a year. Empty: not said. |
| `currency` | text | yes, else empty | The currency of that pay. The form of today only knows euro; the others are from the older form. <br>empty: No pay given.<br>`EUR`: Euro.<br>`GBP`: British pound.<br>`USD`: US dollar.<br>`CAD`: Canadian dollar.<br>`AUD`: Australian dollar.<br>`INR`: Indian rupee. |
| `keywords` | text | yes, else empty | Search words from the older form. Not filled any more, still shown where they are there. |
| `weekly_goal` | integer | no | How many applications a week the team plans for this customer, 1 to 250. Empty: no goal. |
| `permission_type` | text | yes, else empty | Their right to work in Ireland in words, such as Stamp 1G, Stamp 2, Stamp 4 or Citizen or settled. |
| `permission_end` | text | no | The day that right ends. Empty: no end, or not said. |

### candidate_links

The customer’s LinkedIn page. The same link stands in the form (profile_json); this row says who set it last.

- One row: one customer whose link was set at least once.
- Personal data: yes.
- Kept: As long as the account. When the account is deleted, this goes too.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `candidate_id` | text, key | yes | The customer. Points to [candidates](#candidates).id. |
| `linkedin_url` | text | no | The address of the page. Empty: it was taken out. |
| `updated_at` | text | yes | When it was last changed. |
| `updated_by` | text | yes | Who changed it: customer, the email of a teammate, or an agent. |

### customer_addresses

Two more email addresses of a customer beside the one they sign in with: the one made only for applying, and an own one that gets a copy of the reports.

- One row: one customer who gave at least one of them.
- Personal data: yes.
- Kept: As long as the account. When the account is deleted, this goes too.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `candidate_id` | text, key | yes | The customer. Points to [candidates](#candidates).id. |
| `jobs_email` | text | no | The address made only for applying. It stands on the CVs and in the forms of employers. Empty: none. |
| `jobs_at` | text | no | When jobs_email was last set or taken out. |
| `jobs_by` | text | no | Who did that: customer, or the email of a teammate. |
| `personal_email` | text | no | The customer’s own address that gets a copy of the weekly and monthly report once it is proven. Empty: none. |
| `personal_at` | text | no | When personal_email was last set or taken out. |
| `personal_by` | text | no | Who did that: customer, or the email of a teammate. |
| `personal_proven_at` | text | no | When the customer opened the link we sent to personal_email. Empty: not proven, so nothing goes there. |
| `proof_hash` | text | no | The hash of the code in that link. Empty once it was used. |
| `proof_until` | text | no | Until when the link works: 7 days after it was sent. |
| `proof_sent_at` | text | no | When the link was sent. |

### customer_facts

What is true about a customer’s work life, as plain text. An agent drafts it from their own CV, a teammate checks and confirms it. Only the confirmed text is used to write CVs.

- One row: one customer.
- Personal data: yes.
- Kept: As long as the account. When the account is deleted, this goes too.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `candidate_id` | text, key | yes | The customer. Points to [candidates](#candidates).id. |
| `draft_text` | text | no | The newest draft, from an agent or typed by a teammate. |
| `draft_cv_id` | text | no | The own CV the draft was read from. Points to [candidate_cvs](#candidate_cvs).id. |
| `draft_at` | text | no | When the draft was saved. |
| `confirmed_text` | text | no | The text a teammate confirmed. Empty: nothing may be written for this customer yet. |
| `confirmed_cv_id` | text | no | The own CV that was there when it was confirmed. A newer CV asks for a new look. Points to [candidate_cvs](#candidate_cvs).id. |
| `confirmed_by` | text | no | The teammate who confirmed it. |
| `confirmed_at` | text | no | When it was confirmed. |
| `version` | integer | yes, else `1` | Goes up by 1 at every save, so that two people never save over each other. |
| `updated_at` | text | yes | When draft or confirmed text last changed. |

### customer_setups

What the team set up for a customer, and how the customer said yes to it: by phone, WhatsApp, email or in person.

- One row: one step the team did for a customer.
- Personal data: yes.
- Kept: As long as the account. When the account is deleted, this goes too.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | Its number. |
| `candidate_id` | text | yes | The customer. Points to [candidates](#candidates).id. |
| `revision` | integer | no | The revision of application_permissions this step made. Empty for account, profile and cv. |
| `action` | text | yes | What was done. <br>`account`: The account was made.<br>`profile`: The form was saved.<br>`cv`: Their CV was uploaded.<br>`active`: Applications were switched on.<br>`paused`: Applications were paused.<br>`withdrawn`: Applications were stopped. |
| `channel` | text | yes | How the customer agreed. <br>`whatsapp-call`: In a WhatsApp call.<br>`whatsapp`: In a WhatsApp message.<br>`phone`: On the phone.<br>`email`: By email.<br>`in-person`: Face to face. |
| `note` | text | yes, else empty | What the teammate wrote about it, at most 300 letters. |
| `staff_email` | text | yes | The teammate who did it. |
| `created_at` | text | yes | When it was done. |

### onboarding_drafts

The customer’s form before applications are switched on, and what the team saved in it half way. Afterwards the form lives in application_permissions.

- One row: one customer whose form waits.
- Personal data: yes.
- Kept: Until applications are switched on, or as long as the account.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `candidate_id` | text, key | yes | The customer. Points to [candidates](#candidates).id. |
| `cv_id` | text | yes | The own CV that was there at the last save. An empty text: none yet. Points to [candidate_cvs](#candidate_cvs).id. |
| `profile_json` | text | yes | The answers of the form. Holds: An object with one entry an answer, the same as application_permissions.profile_json. The names are listed under Keys. |
| `updated_at` | text | yes | When it was last saved. |

### application_permissions

May we apply for this customer? The switch, and the form with everything an application needs. There is no row until it was switched on once.

- One row: one customer who switched applications on.
- Personal data: yes.
- Kept: As long as the account. When the account is deleted, this goes too.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `candidate_id` | text, key | yes | The customer. Points to [candidates](#candidates).id. |
| `mode` | text | yes | How the switch stands. <br>`active`: On: roles are looked for and applications sent.<br>`paused`: Paused by the customer or the team: nothing new is sent.<br>`withdrawn`: Stopped. It can be switched on again. |
| `revision` | integer | yes | Goes up by 1 at every change of the switch or the form. |
| `cv_id` | text | yes | The own CV of the customer it was switched on with. An empty text: none. Points to [candidate_cvs](#candidate_cvs).id. |
| `profile_json` | text | yes | The answers of the form: the profile applications are filled in with. Holds: An object with one entry an answer, such as name, roles, locations and visaType. All names are listed under Keys. |
| `updated_at` | text | yes | When switch or form last changed. |

### application_permission_events

Every change of the switch and the form, so that it can be shown what the customer allowed on which day.

- One row: one revision of a customer’s switch.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: As long as the account. When the account is deleted, this goes too.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `candidate_id` | text, key | yes | The customer. Points to [candidates](#candidates).id. |
| `revision` | integer, key | yes | The number of the change, as in application_permissions. |
| `mode` | text | yes | How the switch stood after it: active, paused or withdrawn. |
| `occurred_at` | text | yes | When it changed. |

### service_deletion_requests

Accounts that will be deleted. With a day (goes_on) the account goes on that day. Without one it waits for an owner, who gets a task after 21 days and an alert from day 28. Nothing is sent for them any more, only the email about it.

- One row: one account that will be deleted.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: Until the account is deleted. A row with a day also goes when the account stays: the person or the team keeps it, or the person logs in to one that the team deleted.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `candidate_id` | text, key | yes | The customer. Points to [candidates](#candidates).id. |
| `requested_at` | text | yes | When it began: they asked, or an owner deleted the account. |
| `how` | text | no | Who wants it gone. Empty: a customer asked, and an owner deletes the account. <br>`self`: The person deleted their account in their dashboard. Only they can keep it.<br>`team`: An owner deleted it on the Database page. The team can keep it there, and logging in keeps it too. |
| `goes_on` | text | no | The day on which the account goes by itself, 28 days after it began. It moves on by a day while something is in the way, such as a call that is still to come. Empty: it waits for an owner. |
| `by_email` | text | no | The owner who deleted the account, when how is team. |

### funnel_leads

Everybody who filled in the fit check or the CV check on the website. It says who they are, what holds them up and what we recommended.

- One row: one fit check or CV check.
- Personal data: yes.
- Kept: A year after the last change. Who became a customer stays. From the bin of the Database page after 30 days.
- On the Database page: Leads.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | Its number. |
| `enquiry_id` | text | no | The same form as a website message, with the words they wrote. Empty once that message was deleted. Points to [public_enquiries](#public_enquiries).id. |
| `name` | text | yes | Their name. |
| `email` | text | yes | Their email address. |
| `phone` | text | no | Their phone number. Empty: not given. |
| `country` | text | yes | The country the form was for. Not where somebody lives: who is abroad says so in visa_type. <br>`IE`: Ireland. Every new form.<br>`UK`: The UK, from an older form. |
| `visa_type` | text | yes | Their right to work in words: Stamp 2, Stamp 1G, Stamp 1, Stamp 4, a citizen, I live outside Ireland, Not sure. Empty for a CV check. |
| `permission_end` | text | no | The day their permission ends. Empty: not said. |
| `graduation_date` | text | no | The day they finish or finished their studies. Empty: not said. |
| `target_role` | text | yes | The job they are looking for. |
| `blocker` | text | yes | What holds them up, as they ticked it. <br>`no_replies`: They apply and hear nothing back.<br>`sponsorship`: They do not know which employers can sponsor.<br>`resume`: Their CV does not get through. Always set for a CV check.<br>`no_time`: No time to search and apply.<br>`other`: Something else. |
| `recommended_service` | text | yes | The service the page recommended: application-support or linkedin. Older rows also have cv or career-launch-package. |
| `score` | integer | yes | How soon to contact them, 0 to 100. Higher is sooner. |
| `consent_version` | text | yes | Which wording of the consent they saw, such as fit-check-v1. |
| `marketing_opt_in` | integer | yes, else `0` | May we send news and offers? <br>`0`: They did not.<br>`1`: They ticked the box. |
| `utm_source` | text | no | Where the visit came from, from the link they opened (utm_source). |
| `utm_medium` | text | no | The kind of link (utm_medium), for example social. |
| `utm_campaign` | text | no | The campaign in the link (utm_campaign). |
| `landing_page` | text | no | The path of the page where the form was filled in. |
| `status` | text | yes, else `new` | How far we are with them. <br>`new`: Nobody answered yet.<br>`contacted`: A teammate wrote or called.<br>`call_booked`: They booked a call.<br>`converted`: They became a customer.<br>`closed`: Nothing comes of it. |
| `created_at` | text | yes | When the form was sent. |
| `updated_at` | text | yes | When it last changed. |
| `source` | text | yes, else `fit-check` | Which form it was. <br>`fit-check`: The fit check.<br>`cv-check`: The free CV check. |
| `cv_score` | integer | no | The score of the CV check, 0 to 100. Empty for a fit check. |
| `quote_sent_at` | text | no | When a teammate marked that the quote was sent. |
| `shelf` | text | no | Where the row stands on the Database page. Empty: in use. <br>`archived`: Kept, but left out of the lists the team works with.<br>`deleted`: In the bin: out of every list. It can be put back for 30 days, then it is removed. |
| `shelf_at` | text | no | When it was archived or deleted. |
| `shelf_by` | text | no | The teammate who archived or deleted it. |

### intro_calls

Calls in the calendar: the free first call people book on the website, and the 1-on-1 sessions of customers.

- One row: one booked call.
- Personal data: yes.
- Kept: A first call of somebody without an account: a year after it. Of a customer: as long as the account. From the bin of the Database page after 30 days.
- On the Database page: Calls.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | Its number. |
| `enquiry_id` | text | no | The booking as a website message. Empty once that message was deleted. Points to [public_enquiries](#public_enquiries).id. |
| `lead_id` | text | no | The fit check it belongs to. Empty: none, or it was deleted. Points to [funnel_leads](#funnel_leads).id. |
| `name` | text | yes | Who booked it. |
| `email` | text | yes | Their email address. |
| `starts_at` | text | yes | When the call starts. No two calls that stand have the same time. |
| `duration_min` | integer | yes, else `30` | How many minutes it takes. |
| `status` | text | yes, else `booked` | What became of it. <br>`booked`: It is still to come, or nobody noted yet how it went.<br>`done`: They showed up.<br>`cancelled`: It was called off.<br>`no_show`: They did not come. |
| `created_at` | text | yes | When it was booked. |
| `kind` | text | yes, else `intro` | What kind of call. <br>`intro`: The free first call.<br>`session`: A 1-on-1 session of a customer. |
| `candidate_id` | text | no | The customer, when they have an account. Empty for somebody without one. Points to [candidates](#candidates).id. |
| `phone` | text | no | The number to call, when they gave one. |
| `meet_url` | text | no | The link to the video call. |
| `calendar_event_id` | text | no | The event in the Google calendar of the team. Empty: not there, or taken out again. |
| `cancelled_at` | text | no | When it was called off. |
| `cancelled_by` | text | no | Who called it off: guest, or the email of a teammate. |
| `moved_from` | text | no | The earlier time, when it was moved. |
| `assignee_email` | text | no | The teammate who takes the call. Empty: the one who looks after the customer, else nobody yet. |
| `given_by` | text | no | The teammate who gave it to them. |
| `done_by` | text | no | The teammate who noted how it went. |
| `done_at` | text | no | When that was noted. |
| `shelf` | text | no | Where the row stands on the Database page. Empty: in use. <br>`archived`: Kept, but left out of the lists the team works with.<br>`deleted`: In the bin: out of every list. It can be put back for 30 days, then it is removed. |
| `shelf_at` | text | no | When it was archived or deleted. |
| `shelf_by` | text | no | The teammate who archived or deleted it. |

### early_access_signups

People who asked to hear from us before the service opened.

- One row: one email address.
- Personal data: yes.
- Kept: No fixed end. It goes when an owner deletes it, 30 days after that, or when the person is erased.
- On the Database page: Early sign-ups.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `email` | text, key | yes | Their address, in small letters. |
| `created_at` | text | yes | When they signed up. |
| `consent_version` | text | yes | Which wording of the consent they saw: early-access-v2 today. |
| `shelf` | text | no | Where the row stands on the Database page. Empty: in use. <br>`archived`: Kept, but left out of the lists the team works with.<br>`deleted`: In the bin: out of every list. It can be put back for 30 days, then it is removed. |
| `shelf_at` | text | no | When it was archived or deleted. |
| `shelf_by` | text | no | The teammate who archived or deleted it. |

### crm_people

Contacts: one record for every email address we know. Website forms and accounts flow in by themselves; imports, the feed and teammates add more. A customer has a contact record too.

- One row: one person.
- Personal data: yes.
- Kept: No fixed end. It goes when an owner deletes it, 30 days after that, or when the account is deleted.
- On the Database page: Contacts.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | Its number. |
| `email` | text | yes | The address, in small letters. No two records have the same one. |
| `first_name` | text | yes, else empty | First name. |
| `last_name` | text | yes, else empty | Last name. |
| `phone` | text | no | Phone number. |
| `job_title` | text | no | Their job. |
| `company_id` | text | no | The company they work for. Points to [crm_companies](#crm_companies).id. |
| `linkedin_url` | text | no | Their LinkedIn page. |
| `city` | text | no | Where they live or work. |
| `kind` | text | yes, else `graduate` | What kind of person. <br>`graduate`: Somebody who looks for a job.<br>`employer`: Works for a company that hires.<br>`partner`: Works with us.<br>`other`: Somebody else. |
| `lifecycle` | text | yes, else `lead` | How close they are to being a customer. Website forms only move it up. Customer and past customer are not saved here: they come from the paid services. <br>`prospect`: We found them, they never wrote.<br>`subscriber`: They only want to hear from us.<br>`lead`: They wrote or have an account.<br>`qualified`: They booked a call, or a teammate says we can help them.<br>`other`: Not somebody we sell to. |
| `lead_status` | text | yes, else `new` | How far the talk with them is. Set by the team. <br>`new`: Nobody tried yet.<br>`attempting`: We try to reach them.<br>`connected`: We talked.<br>`bad_timing`: Not now.<br>`unqualified`: Not somebody we can help. |
| `owner_email` | text | no | The teammate who looks after this contact. |
| `source` | text | yes | Where we got them from first. <br>`website`: A form on the website.<br>`account`: They made an account.<br>`import`: A file a teammate uploaded.<br>`scraper`: The feed of our contact finder.<br>`manual`: A teammate typed them in. |
| `source_detail` | text | yes, else empty | That in more words, such as Fit check, Intro call or the name of the list. |
| `latest_source` | text | no | Where we heard of them last. <br>`website`: A form on the website.<br>`account`: They made an account.<br>`import`: A file a teammate uploaded.<br>`scraper`: The feed of our contact finder.<br>`manual`: A teammate typed them in. |
| `latest_source_at` | text | no | When that was. |
| `consent` | text | yes, else `none` | May we send them news and offers, and why. <br>`none`: No.<br>`opt_in`: They said yes.<br>`customer`: They are a customer.<br>`legitimate_interest`: They did not say yes, but we have a lawful reason to write. It stands in consent_note. |
| `consent_at` | text | no | Since when. |
| `consent_note` | text | yes, else empty | Where that yes or that reason comes from. |
| `do_not_contact` | integer | yes, else `0` | Nobody writes or calls. <br>`0`: Contact is fine.<br>`1`: Do not contact. |
| `dnc_reason` | text | yes, else empty | Why not to contact them. |
| `dnc_at` | text | no | Since when not to contact them. |
| `email_status` | text | yes, else `unknown` | Does the address work? <br>`unknown`: Nobody checked.<br>`valid`: Checked, it works.<br>`risky`: Checked, not certain.<br>`invalid`: Checked, it does not work.<br>`bounced`: An email came back. |
| `confidence` | integer | no | How certain the contact finder is about the address, 0 to 100. Empty: not from there. |
| `tags` | text | yes, else `[]` | Words the team put on them. Holds: A list of at most 10 short texts. |
| `needs_review` | integer | yes, else `0` | Maybe the same person stands here twice. <br>`0`: Nothing to look at.<br>`1`: A teammate should look and merge, or say it is fine. |
| `review_reason` | text | yes, else empty | Why we think so: the same phone, or the same name and company. |
| `candidate_id` | text | no | Their account. Empty: they have none. Points to [candidates](#candidates).id. |
| `import_id` | text | no | The upload or feed that added them. Points to [crm_imports](#crm_imports).id. |
| `merged_into` | text | no | The record that stays, when two were merged into one. Empty: this one is in use. Points to [crm_people](#crm_people).id. |
| `last_activity_at` | text | no | When anything last happened with them. |
| `created_by` | text | yes | Who added them: website, feed, or the email of a teammate. |
| `created_at` | text | yes | When they were added. |
| `updated_by` | text | yes | Who last changed the record. |
| `updated_at` | text | yes | When it was last changed. |
| `shelf` | text | no | Where the row stands on the Database page. Empty: in use. <br>`archived`: Kept, but left out of the lists the team works with.<br>`deleted`: In the bin: out of every list. It can be put back for 30 days, then it is removed. |
| `shelf_at` | text | no | When it was archived or deleted. |
| `shelf_by` | text | no | The teammate who archived or deleted it. |

### crm_companies

The companies, universities and agencies our contacts work for.

- One row: one company.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: No fixed end. It goes when an owner deletes it, 30 days after that.
- On the Database page: Companies.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | Its number. |
| `name` | text | yes | Its name. |
| `domain` | text | no | Its site without www, such as example.com. Used to find it again. No two companies have the same one. |
| `website` | text | no | The address of its website. |
| `linkedin_url` | text | no | Its LinkedIn page. |
| `kind` | text | yes, else `employer` | What kind of company. <br>`employer`: It hires people.<br>`university`: A university or college.<br>`agency`: A recruitment agency.<br>`partner`: It works with us.<br>`other`: Something else. |
| `industry` | text | no | What it does. |
| `size` | text | no | How many people work there. <br>`1-10`: Up to 10.<br>`11-50`: 11 to 50.<br>`51-200`: 51 to 200.<br>`201-1000`: 201 to 1,000.<br>`1000+`: More than 1,000. |
| `city` | text | no | Where it is. |
| `owner_email` | text | no | The teammate who looks after it. |
| `source` | text | yes | Where we got it from. <br>`website`: A form on the website.<br>`account`: An account.<br>`import`: A file a teammate uploaded.<br>`scraper`: The feed of our contact finder.<br>`manual`: A teammate typed it in. |
| `source_detail` | text | yes, else empty | That in more words, such as the name of the list. |
| `import_id` | text | no | The upload or feed that added it. Points to [crm_imports](#crm_imports).id. |
| `merged_into` | text | no | The record that stays, when two were merged. Empty: this one is in use. Points to [crm_companies](#crm_companies).id. |
| `created_by` | text | yes | Who added it: feed, or the email of a teammate. |
| `created_at` | text | yes | When it was added. |
| `updated_by` | text | yes | Who last changed it. |
| `updated_at` | text | yes | When it was last changed. |
| `shelf` | text | no | Where the row stands on the Database page. Empty: in use. <br>`archived`: Kept, but left out of the lists the team works with.<br>`deleted`: In the bin: out of every list. It can be put back for 30 days, then it is removed. |
| `shelf_at` | text | no | When it was archived or deleted. |
| `shelf_by` | text | no | The teammate who archived or deleted it. |

### crm_activities

The timeline of a contact or a company: notes, calls and meetings the team wrote down, and every change of the record. It is what the Database page shows under a contact.

- One row: one entry.
- Personal data: yes.
- Kept: As long as the contact or the company it belongs to.
- On the Database page: inside Contacts, inside Companies.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | Its number. |
| `kind` | text | yes | What kind of entry. <br>`note`: A note.<br>`email`: An email somebody wrote down.<br>`call`: A phone call.<br>`meeting`: A meeting.<br>`linkedin`: Something on LinkedIn.<br>`social`: Something on another network.<br>`import`: Not written any more.<br>`stage`: The stage was changed.<br>`merge`: Two records were merged.<br>`edit`: The record was changed. |
| `direction` | text | no | Who wrote or called. Empty: does not matter here. <br>`in`: They did.<br>`out`: We did. |
| `subject` | text | yes, else empty | What it was about, in a few words. |
| `body` | text | yes, else empty | The note itself. |
| `occurred_at` | text | yes | When it happened. A teammate may type in an earlier day. |
| `source` | text | yes, else `manual` | Where the entry came from. Always manual today. |
| `external_ref` | text | no | Not used any more: no code writes or reads it. |
| `person_id` | text | no | The contact it belongs to. Points to [crm_people](#crm_people).id. |
| `company_id` | text | no | The company it belongs to. Points to [crm_companies](#crm_companies).id. |
| `deal_id` | text | no | Not used any more: it named a sale (crm_deals). Points to [crm_deals](#crm_deals).id. |
| `created_by` | text | yes | The teammate who wrote it. |
| `created_at` | text | yes | When it was saved. |

### crm_deals

Not used any more. Sales in steps from new to won, from the time before the paid services stood in customer_services. No page shows it and nothing adds a row.

- One row: one possible sale.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: Old rows stay. When a person is erased, their name and link are taken out.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | Its number. |
| `name` | text | yes | What the sale was called. |
| `stage` | text | yes, else `new` | How far it was. <br>`new`: Just started.<br>`qualified`: It could work.<br>`proposal`: We sent an offer.<br>`won`: Sold.<br>`lost`: Not sold. |
| `amount_cents` | integer | yes, else `0` | The price in euro cents. No code reads it. |
| `close_on` | text | no | The day we hoped to sell it. No code reads it. |
| `service` | text | no | Which service it was about. No code reads it. |
| `person_id` | text | no | The contact. Points to [crm_people](#crm_people).id. |
| `company_id` | text | no | The company. Points to [crm_companies](#crm_companies).id. |
| `owner_email` | text | no | The teammate who looked after it. |
| `lost_reason` | text | yes, else empty | Why it was not sold. |
| `closed_at` | text | no | When it was won or lost. |
| `created_by` | text | yes | Who made it. |
| `created_at` | text | yes | When it was made. |
| `updated_by` | text | yes | Who last changed it. |
| `updated_at` | text | yes | When it was last changed. |

### crm_lists

Filters of Contacts the team saved under a name, to open them again with one click. Everybody in the team sees them.

- One row: one saved filter.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: Until a teammate removes it.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | Its number. |
| `name` | text | yes | The name of the list. |
| `object` | text | yes | What the list shows. Only people today. <br>`people`: Contacts.<br>`companies`: Not used any more.<br>`deals`: Not used any more. |
| `filter` | text | yes | What was chosen. Holds: An object with only what is set: segment, stage, source, sort, q (search words), owner, tag, company, review, dnc. |
| `created_by` | text | yes | The teammate who made it. |
| `created_at` | text | yes | When it was made. |
| `updated_at` | text | yes | When it was last saved. |

### crm_imports

Every time people were added to Contacts in one go, from a file or by the feed. An import can be undone.

- One row: one upload, or one call of the feed.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: A year. The people it added stay.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | Its number. |
| `object` | text | yes | What was added. Only people today. <br>`people`: Contacts, and the companies they work for.<br>`companies`: Not used any more. |
| `source` | text | yes | How they came. <br>`import`: A file a teammate uploaded.<br>`scraper`: The feed of our contact finder. |
| `source_detail` | text | yes, else empty | Where the list comes from, as the teammate wrote it. |
| `file_name` | text | yes, else empty | The name of the file. |
| `rows_total` | integer | yes, else `0` | How many rows were sent. |
| `rows_added` | integer | yes, else `0` | How many new people came in. |
| `rows_updated` | integer | yes, else `0` | How many we knew already. Only their empty boxes were filled. |
| `rows_skipped` | integer | yes, else `0` | How many could not be used. |
| `created_by` | text | yes | Who did it: feed, or the email of a teammate. |
| `created_at` | text | yes | When it was done. |
| `undone_by` | text | no | The teammate who undid it. |
| `undone_at` | text | no | When it was undone. Empty: it stands. |

### crm_suppressions

People who were erased, so that no import and no round of emails brings them back. Only a hash of the address is kept.

- One row: one address, as a hash.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: For ever: it is the only way to keep somebody out.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `email_hash` | text, key | yes | SHA-256 of the address in small letters. The address itself cannot be read out of it. |
| `reason` | text | yes | Why. <br>`erased`: The person was erased, or their account deleted.<br>`request`: Never written by the code of today. |
| `created_by` | text | yes | The teammate who erased them. |
| `created_at` | text | yes | When. |

### linkedin_people

The people a customer writes to on LinkedIn, with the words for each. A teammate adds them by hand, and the request is sent by hand, from the customer's own account.

- One row: one person for one customer.
- Personal data: yes.
- Kept: 30 days when nobody wrote to them, otherwise a year after the last thing that happened. When the customer is deleted, this goes too.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | Its number. |
| `candidate_id` | text | yes | The customer who writes. Points to [candidates](#candidates).id. |
| `match_id` | text | no | The role it is about. Empty: none. Points to [matches](#matches).id. |
| `name` | text | yes | The name of the person. |
| `title` | text | no | Their job. |
| `company` | text | yes | Their company. |
| `url` | text | yes | Their LinkedIn profile. One person is in the list of a customer once. |
| `note` | text | no | The note with the request, at most 200 characters. Empty: none yet, or the request goes without one. |
| `message` | text | no | The message once they accept. |
| `follow` | text | no | The second message, when no answer came for a week. |
| `state` | text | yes, else `new` | How far it is. <br>`new`: The note is not written yet.<br>`ready`: Ready: a person can send the request.<br>`sent`: The request went out.<br>`accepted`: They accepted.<br>`answered`: They answered.<br>`no`: Closed: no answer, or a no.<br>`skip`: Left out. |
| `why` | text | no | Why no note could be written. |
| `added_by` | text | yes | The teammate who added them. |
| `added_at` | text | yes | When. |
| `state_by` | text | yes | Who put them where they stand now: a teammate, or agent: and a name. |
| `state_at` | text | yes | Since when. |
| `sent_on` | text | no | The day in Ireland on which the request went out. For each customer 10 a day and 60 in 7 days are the most. |
| `sent_by` | text | no | The teammate who sent it. |
| `accepted_at` | text | no | When they accepted. |
| `message_at` | text | no | When the message went out. |
| `follow_at` | text | no | When the second message went out. |
| `answered_at` | text | no | When they answered. |

### hiring_contacts

People and inboxes at companies that hire, with their work address only. Rounds of emails for customers go to them. They come from an upload of the team or from our contact finder.

- One row: one work address.
- Personal data: yes.
- Kept: 2 years after the last change, a year after the last email to them, 30 days when a person of an upload never got one. Who says no goes at once. From the bin of the Database page after 30 days.
- On the Database page: HR contacts.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | Its number. |
| `email` | text | yes | The work address, in small letters. Private addresses are refused. |
| `full_name` | text | no | Their name. Empty for an inbox. |
| `title` | text | no | Their job. |
| `company` | text | yes | The company. |
| `company_domain` | text | yes | The site of the company, such as example.com. The address is always at that site. |
| `kind` | text | yes | What they do there. <br>`hr`: Works in HR.<br>`talent`: Looks for new people.<br>`hiring-manager`: Leads the team that hires, or the company.<br>`inbox`: An inbox for applications, no person.<br>`other`: Nothing to do with hiring, or not known. Gets no email. |
| `job_function` | text | no | The field a hiring manager leads: sales, customer, marketing, finance, data, design, product, engineering, legal, operations or people. |
| `verification` | text | yes | How certain the address is. <br>`printed`: It stands on a page of the company.<br>`vendor`: A checking service said it works.<br>`pattern`: Guessed from other addresses there. Gets no email.<br>`unknown`: Not checked. |
| `source` | text | no | What added them: Upload, or the name of the tool. |
| `synced_by` | text | yes | Who saved them: the email of a teammate, or an agent. |
| `created_at` | text | yes | When they were added. |
| `updated_at` | text | yes | When they were last changed. |
| `company_key` | text | no | The company’s name made plain (small letters, no Ltd), so that the same company is found again. |
| `first_name` | text | no | The first name for the greeting. Empty: the name is used as it is. |
| `country` | text | no | The country they work in. Only IE gets emails. Empty: not known. |
| `tag` | text | no | The name of the list or search they came with, so that a round can take exactly these. |
| `note` | text | no | A line from the file of the team. |
| `source_url` | text | no | The page where the address was found. Without it nobody writes to them. |
| `source_on` | text | no | The day it was found there. |
| `invites` | integer | yes, else `0` | Does the page ask people to send applications to this address? <br>`0`: No, or not known.<br>`1`: Yes. |
| `upload_id` | text | no | The upload of the team they came with. Empty: from a tool. |
| `mail_state` | text | yes, else empty | May an email go there? <br>empty: Yes, when country and source are known.<br>`look`: No: the website is only guessed, a teammate should look.<br>`bounced`: No: the address does not work.<br>`left`: No: they left the company. |
| `last_mail_at` | text | no | When the last email of any customer went to them. |
| `rest_until` | text | no | Nobody writes to them before then, because they asked for a rest. |
| `shelf` | text | no | Where the row stands on the Database page. Empty: in use. <br>`archived`: Kept, but left out of the lists the team works with.<br>`deleted`: In the bin: out of every list. It can be put back for 30 days, then it is removed. |
| `shelf_at` | text | no | When it was archived or deleted. |
| `shelf_by` | text | no | The teammate who archived or deleted it. |

### hiring_contact_optouts

Who is never written to: people who said no, and whole companies. Every tool and every round of emails looks here first.

- One row: one address, or one company.
- Personal data: yes.
- Kept: For ever, but an owner can take an address off the list.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `email` | text, key | yes | The address in small letters. For a whole company it is *@ and its site, such as *@example.com. |
| `source` | text | yes | Where the no was written down. <br>`gradharbour`: Here, by the team, by an answer that said no, or by an uploaded list.<br>`ops-console`: In the console of our contact finder. |
| `reason` | text | no | Why. List: and a name means an uploaded list of people never to write to. |
| `recorded_by` | text | yes | The teammate or the agent who wrote it down. |
| `recorded_at` | text | yes | When. |

### hiring_contact_sends

Emails the team sent by hand to people who hire before December 2026. Nothing new is written here: today they stand in outreach_mails.

- One row: one email that was sent.
- Personal data: yes.
- Kept: As long as the account. When the account is deleted, this goes too.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | Its number. |
| `email` | text | yes | Whom it went to. When that person was erased: deleted contact and the number. Points to [hiring_contacts](#hiring_contacts).email. |
| `match_id` | text | yes | The role it was about. Points to [matches](#matches).id. |
| `candidate_id` | text | yes | The customer. Points to [candidates](#candidates).id. |
| `sent_by` | text | yes | The teammate who sent it. |
| `sent_at` | text | yes | When. |

## Messages: the tables

### public_enquiries

Every message from the website: the contact form, session requests, the fit check, the CV check and booked calls. Also mail to support@ from people who have no account.

- One row: one message.
- Personal data: yes.
- Kept: 90 days. From the bin of the Database page after 30 days.
- On the Database page: Website messages.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the message. |
| `reply_email` | text | no | The address of the person, where our answer goes. |
| `message` | text | yes | What they wrote, or the answers of the form as text. |
| `created_at` | text | yes | When it came. |
| `workflow_status` | text | yes, else `new` | How far we are with it. <br>`new`: Nobody answered yet.<br>`replied`: We answered.<br>`closed`: Done, with or without an answer. |
| `replied_by` | text | no | Who answered: a teammate, or Gmail when the answer was seen in the mailbox. |
| `replied_at` | text | no | When we answered. |
| `customer_name` | text | no | The name they gave. |
| `spam_status` | text | yes, else `clean` | What the spam check says. <br>`clean`: Fine.<br>`suspect`: Looks odd. It is shown with a mark, so a teammate checks it.<br>`spam`: Spam. It stands in the Spam list and nobody gets an email about it. |
| `spam_reasons` | text | no | Why the check thinks so, or which teammate marked it as spam or not spam. |
| `source` | text | no | Where the person came from. <br>`linkedin`: LinkedIn.<br>`facebook`: Facebook.<br>`instagram`: Instagram.<br>`youtube`: YouTube.<br>`x`: X.<br>`whatsapp`: WhatsApp.<br>`tiktok`: TikTok.<br>`reddit`: Reddit.<br>`search`: A search engine.<br>`email`: An email, or they wrote to support@.<br>`ads`: A paid ad.<br>`referral`: Another website.<br>`direct`: Straight to our site, or not known. |
| `source_detail` | text | no | That in more words: the tags of the link, the other site, and the first page they saw. Mail to support@ says support@ mail. |
| `gmail_thread` | text | no | The number of the conversation in our Gmail, so that an answer there is seen here. |
| `assignee_email` | text | no | The teammate who has it. Empty: nobody was named. |
| `given_by` | text | no | Who gave it to them. |
| `shelf` | text | no | Where the row stands on the Database page. Empty: in use. <br>`archived`: Kept, but left out of the lists the team works with.<br>`deleted`: In the bin: out of every list. It can be put back for 30 days, then it is removed. |
| `shelf_at` | text | no | When it was archived or deleted. |
| `shelf_by` | text | no | The teammate who archived or deleted it. |

### support_messages

A message of a customer, from their page or by email. The team can begin one too: then message is the headline and reply is what we wrote.

- One row: one message, with all answers to it in support_replies.
- Personal data: yes.
- Kept: As long as the account. When the account is deleted, this goes too. From the bin of the Database page after 30 days.
- On the Database page: Customers’ messages.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the message. |
| `candidate_id` | text | yes | The customer. Points to [candidates](#candidates).id. |
| `message` | text | yes | What the customer wrote, or the headline when we wrote first. One about a role starts with About and the name of the role. |
| `created_at` | text | yes | When it was written. |
| `reply` | text | no | The newest answer. All of them stand in support_replies. An answer the site gave by itself stands here too. |
| `replied_at` | text | no | When that answer was written. |
| `match_id` | text | no | The role the message is about. Empty: about none. Points to [matches](#matches).id. |
| `assignee_email` | text | no | The teammate who has it. Empty: nobody was named. |
| `given_by` | text | no | Who gave it to them. |
| `shelf` | text | no | Where the row stands on the Database page. Empty: in use. <br>`archived`: Kept, but left out of the lists the team works with.<br>`deleted`: In the bin: out of every list. It can be put back for 30 days, then it is removed. |
| `shelf_at` | text | no | When it was archived or deleted. |
| `shelf_by` | text | no | The teammate who archived or deleted it. |

### support_replies

All our answers to a message of a customer.

- One row: one answer.
- Personal data: yes.
- Kept: As long as the message.
- On the Database page: inside Customers’ messages.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | integer, key | yes | Counts 1, 2, 3. |
| `message_id` | text | yes | The message that was answered. Points to [support_messages](#support_messages).id. |
| `reply` | text | yes | The answer. |
| `created_at` | text | yes | When it was sent. |
| `actor_email` | text | no | The teammate who answered. Empty: the site answered by itself. |

### inbound_mail

Every email that came to support@. The text goes on into support_messages for a customer, or into public_enquiries for anybody else.

- One row: one email.
- Personal data: yes.
- Kept: 90 days, a year when it is from a customer. Refused mail 30 days. From the bin of the Database page after 30 days.
- On the Database page: Support emails.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the row. |
| `message_id` | text | no | The Message-ID the mail came with. No two rows have the same one, so a mail that comes twice is taken once. |
| `from_address` | text | yes | Who sent it. |
| `subject` | text | no | The subject. Empty for refused mail. |
| `body` | text | no | The text without the older mails under it, at most 20,000 letters. Empty for refused mail. |
| `candidate_id` | text | no | The customer, when the address belongs to one. Points to [candidates](#candidates).id. |
| `support_message_id` | text | no | The message it became, for a customer. Points to [support_messages](#support_messages).id. |
| `enquiry_id` | text | no | The message it became, for anybody else. Points to [public_enquiries](#public_enquiries).id. |
| `attachments` | integer | yes, else `0` | How many files hung on it. The files themselves are never kept. |
| `status` | text | yes, else `accepted` | What happened to it. <br>`accepted`: Taken.<br>`rejected`: Refused: the sender is not proven, it is over 1 MB, it went to another address, or it looks like a log-in code.<br>`duplicate`: The same mail once more. Not written any more: a second copy is dropped. |
| `received_at` | text | yes | When it came. |
| `shelf` | text | no | Where the row stands on the Database page. Empty: in use. <br>`archived`: Kept, but left out of the lists the team works with.<br>`deleted`: In the bin: out of every list. It can be put back for 30 days, then it is removed. |
| `shelf_at` | text | no | When it was archived or deleted. |
| `shelf_by` | text | no | The teammate who archived or deleted it. |

### wa_chats

A conversation on WhatsApp.

- One row: one phone number that wrote to us.
- Personal data: yes.
- Kept: 90 days after the last change, once its messages are gone. A number that sent STOP stays, so that we never write to it again. From the bin of the Database page after 30 days.
- On the Database page: WhatsApp chats.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the chat. |
| `wa_id` | text | yes | The phone number: digits with the country code, no plus. |
| `name` | text | yes, else empty | The name WhatsApp shows for them. |
| `state` | text | yes, else `bot` | Who answers. <br>`bot`: The assistant, with answers from our library.<br>`waiting`: It is with the team, and nobody has taken it yet.<br>`human`: A teammate.<br>`closed`: Done. A new message opens it again. |
| `assigned_to` | text | no | The teammate who has the chat. |
| `handoff_reason` | text | yes, else empty | Why it went to the team, such as Asked for a person, or No answer in the library. |
| `handoff_at` | text | no | When it went to the team. |
| `last_in_at` | text | no | When they last wrote. WhatsApp lets us write freely for 24 hours after that. |
| `greeted` | integer | yes, else `0` | Were they told that an assistant answers? <br>`0`: Not yet.<br>`1`: They were told. |
| `opted_out` | integer | yes, else `0` | Did they send STOP? <br>`0`: No.<br>`1`: Yes. Nothing is sent to them any more. |
| `version` | integer | yes, else `1` | Goes up by 1 at every save, so that two people never answer over each other. |
| `created_at` | text | yes | When they first wrote. |
| `updated_at` | text | yes | When the chat last changed. |
| `given_by` | text | no | Who gave it to them. |
| `shelf` | text | no | Where the row stands on the Database page. Empty: in use. <br>`archived`: Kept, but left out of the lists the team works with.<br>`deleted`: In the bin: out of every list. It can be put back for 30 days, then it is removed. |
| `shelf_at` | text | no | When it was archived or deleted. |
| `shelf_by` | text | no | The teammate who archived or deleted it. |

### wa_messages

The messages of a chat on WhatsApp.

- One row: one message.
- Personal data: yes.
- Kept: 90 days, or as long as the chat.
- On the Database page: inside WhatsApp chats.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the message. |
| `chat_id` | text | yes | The chat it belongs to. Points to [wa_chats](#wa_chats).id. |
| `wa_message_id` | text | no | The number WhatsApp gave it. The same message is never saved twice. |
| `direction` | text | yes | Which way it went. <br>`in`: To us.<br>`out`: From us. |
| `author` | text | yes | Who wrote it: customer, bot (the assistant), system (the answer to STOP or START), or the email of a teammate. |
| `body` | text | yes | The text. |
| `status` | text | yes, else `received` | What became of it. <br>`received`: It came in.<br>`sent`: WhatsApp took it.<br>`delivered`: It is on their phone.<br>`read`: They read it.<br>`failed`: WhatsApp did not send it.<br>`not-sent`: We did not send it: they sent STOP, or WhatsApp is not connected. |
| `error` | text | no | Why it failed, in the words of WhatsApp. |
| `kb_entry` | text | no | The answer of the library that the assistant used. Points to [kb_entries](#kb_entries).id. |
| `created_at` | text | yes | When it was written. |

### employer_mails

What an email of an employer says about an application, and what we did with it. The email itself is not kept, only the sentences that count.

- One row: one email about an application.
- Personal data: yes.
- Kept: As long as the application and the account. From the bin of the Database page after 30 days.
- On the Database page: Inbox replies.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | Made from the customer and the number of the email, so the same email is taken once. |
| `candidate_id` | text | yes | The customer. Points to [candidates](#candidates).id. |
| `message_id` | text | yes | The number of the email in their Gmail. It starts with cf- when it came to the address made for applying. |
| `application_id` | text | no | The application it is about. Points to [applications](#applications).id. |
| `choices_json` | text | yes, else `[]` | All applications it can be about, the best first, so that a teammate can choose another one. Holds: A list of application numbers. |
| `sender` | text | no | The address it came from. |
| `subject` | text | no | The subject. |
| `received_at` | text | yes | When the customer got it. |
| `said` | text | yes, else empty | The one or two sentences that decided it. |
| `label` | text | yes | How the site read it. <br>`offer`: An offer.<br>`rejection`: A no.<br>`interview`: An interview.<br>`assessment`: A test.<br>`action`: A request for something, such as papers.<br>`acknowledgement`: The application arrived.<br>`unclear`: Not clear. |
| `why` | text | yes, else empty | Why a teammate has to look at it. Empty: the site was sure. <br>`unclear`: It can mean more than one thing.<br>`which`: More than one application fits.<br>`address`: It is not from the employer’s own address.<br>`sender`: Who sent it is not proven.<br>`spam`: It was in the spam folder.<br>`program`: It has words meant for a computer program.<br>`long`: Too long, or it did not open.<br>`old`: More than two weeks old.<br>`over`: It does not fit how the role stands now.<br>`moved`: An interview may be off or get a new time, and no new day is sure. |
| `state` | text | yes, else `ask` | How far it is. <br>`ask`: A teammate has to say what it means.<br>`done`: Decided.<br>`undone`: Taken back. The site never decides this one by itself again. |
| `answer` | text | no | What it means for the application. <br>`no`: They said no.<br>`interview`: They invite to an interview.<br>`test`: There is a test to do.<br>`offer`: They made an offer.<br>`needs`: They want papers or an answer.<br>`receipt`: It only says that the application arrived.<br>`nothing`: It changes nothing. |
| `act` | text | no | A random word for the last decision, so that only that one is taken back. |
| `decided_by` | text | no | Who decided: the email of a teammate, or the site itself. |
| `decided_at` | text | no | When it was decided. |
| `update_id` | text | no | The line it wrote into the story of the application. Points to [application_updates](#application_updates).id. |
| `task_id` | text | no | The task it made for the team. Points to [staff_tasks](#staff_tasks).id. |
| `meeting_json` | text | no | The interview in it. Holds: start, end, timeZone, format, location, link, deadline, with (who will be there) and state (confirmed, moved or cancelled). |
| `last_day` | text | no | The last day for the test, the papers or the answer to an offer. |
| `before_json` | text | no | How the application stood before, to take the decision back. Holds: status, interviewAt, offerAt, follow, queue, note, stateAt and proof. |
| `created_at` | text | yes | When the site read it. |
| `shelf` | text | no | Where the row stands on the Database page. Empty: in use. <br>`archived`: Kept, but left out of the lists the team works with.<br>`deleted`: In the bin: out of every list. It can be put back for 30 days, then it is removed. |
| `shelf_at` | text | no | When it was archived or deleted. |
| `shelf_by` | text | no | The teammate who archived or deleted it. |

## Emails: the tables

### mail_drafts

Emails the site wrote that a teammate has to read and send. Nothing in here goes out by itself.

- One row: one email.
- Personal data: yes.
- Kept: 90 days after it was sent or put aside. Before that it waits. From the bin of the Database page after 30 days.
- On the Database page: Emails we approve.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the email. |
| `source_key` | text | yes | What it is about, such as update: and a number, or ending: and a service. The same thing never gets a second draft. |
| `kind` | text | yes | What sort of email. The tips and follow-ups of the website have the name of their template here, such as fit-nurture-2-week. <br>`employer-update`: News of an employer.<br>`ending-soon`: A service ends in a week or less.<br>`support-answer`: An AI draft of an answer to mail to support@.<br>`automation`: Written by an automation.<br>`intro-call-no-show`: They missed their call.<br>`application-sent`: An application was sent. Not written any more, and in no list. |
| `marketing` | integer | yes, else `0` | Is it a tip or an offer? <br>`0`: No. It is about their own service or message.<br>`1`: Yes. It only goes to people who said yes to those. |
| `candidate_id` | text | no | The customer it is for. Empty: a lead. Points to [candidates](#candidates).id. |
| `lead_id` | text | no | The lead it is for. Points to [funnel_leads](#funnel_leads).id. |
| `to_email` | text | yes | The address it goes to. |
| `subject` | text | yes | The subject. |
| `body` | text | yes | The text. One minus sign means: a teammate deleted it, and only the mark is kept so that it is not written again. |
| `state` | text | yes, else `draft` | How far it is. <br>`draft`: Waits for a teammate.<br>`sending`: A teammate pressed Send.<br>`sent`: It went out.<br>`discarded`: Put aside. It never goes out.<br>`failed`: It could not be sent. last_error says why. |
| `created_at` | text | yes | When it was written. |
| `decided_by` | text | no | Who sent it or put it aside: a teammate, or unsubscribe link. |
| `decided_at` | text | no | When they did. |
| `sent_at` | text | no | When it went out. |
| `last_error` | text | no | Why it did not go out. |
| `note` | text | no | What the teammate should know before sending. The customer never sees it. |
| `shelf` | text | no | Where the row stands on the Database page. Empty: in use. <br>`archived`: Kept, but left out of the lists the team works with.<br>`deleted`: In the bin: out of every list. It can be put back for 30 days, then it is removed. |
| `shelf_at` | text | no | When it was archived or deleted. |
| `shelf_by` | text | no | The teammate who archived or deleted it. |

### mailings

Emails with tips or an offer that the team wrote for many people. They go only to people who agreed. docs/EMAIL-MARKETING.md is the guide.

- One row: one email.
- Personal data: no.
- Kept: For ever.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the email. The page makes it, so a second press on Send is known as the same one. |
| `subject` | text | yes | The subject. |
| `body` | text | yes | The text as the team wrote it. The greeting, the unsubscribe link and our address are added when it goes out. |
| `link` | text | no | The button under the text. Empty: none. <br>`services`: See our services.<br>`call`: Book a call.<br>`check`: Take the fit check.<br>`dashboard`: Open my dashboard. |
| `audience` | text | yes | JSON: who it is for, a list of accounts (without a service), contacts, customers, or chosen (accounts somebody ticked). |
| `state` | text | yes | How far it is. <br>`going`: Some still wait for it.<br>`stopped`: A teammate stopped it.<br>`done`: Everybody had their turn. |
| `people` | integer | yes, else `0` | For how many people it was made. |
| `sent` | integer | yes, else `0` | How many got it. |
| `failed` | integer | yes, else `0` | How many it could not be sent to. |
| `skipped` | integer | yes, else `0` | How many took their yes back before it was their turn. |
| `unsubscribed` | integer | yes, else `0` | How many pressed Unsubscribe in this email. |
| `note` | text | no | Why it waits, in words for the team. Empty: it does not. |
| `by_email` | text | yes | The teammate who sent it. |
| `created_at` | text | yes | When Send was pressed. |
| `over_at` | text | no | When it was over or stopped. |

### mailing_sends

Who gets a marketing email, and how far it is for each of them.

- One row: one person of one email.
- Personal data: yes.
- Kept: 90 days after everybody had the email. Sooner when the account or the contact is deleted.
- On the Database page: Marketing emails.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the email, a dot and the number of the person. |
| `mailing_id` | text | yes | The email. Points to [mailings](#mailings).id. |
| `person_id` | text | yes | The person in Contacts. Points to [crm_people](#crm_people).id. |
| `email` | text | yes | The address it goes to, in small letters. |
| `first_name` | text | yes, else empty | The name in the greeting. An empty text: Hi there. |
| `state` | text | yes, else `waiting` | How far it is. <br>`waiting`: Not yet their turn.<br>`sending`: It was given to the sender, and the answer is not known yet.<br>`sent`: It went out.<br>`failed`: It could not be sent.<br>`skipped`: They took their yes back before it was their turn. |
| `lot` | text | no | The ones that went to the sender in one call share this number, so the call can be made again without a second email. |
| `tried_at` | text | no | When it was given to the sender. |
| `sent_at` | text | no | When it went out. |
| `left_at` | text | no | When they pressed Unsubscribe in this email. |
| `made_at` | text | yes | When the row was made. |

### service_mail

Emails the site sends to customers by itself: the welcome, reports, news about a service, and the link for the job mailbox. The row stays, so the same email never goes twice.

- One row: one email.
- Personal data: yes.
- Kept: As long as the account. When the account is deleted, this goes too.
- On the Database page: Emails to customers.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | What it is, in words: such as welcome- and the number of the customer, or weekly-, the customer and the day. |
| `candidate_id` | text | yes | The customer. Points to [candidates](#candidates).id. |
| `kind` | text | yes | What sort of email. <br>`welcome`: The welcome after the first log-in.<br>`onboarding`: A reminder to finish the form.<br>`weekly`: The weekly report.<br>`monthly`: The monthly report.<br>`access`: A service was given, changed, renewed, removed or ended, or we answered a message.<br>`service-mode`: Applying was turned on, paused or stopped.<br>`account-setup`: The team made the account.<br>`connect`: The link to connect the job mailbox.<br>`reconnect`: The job mailbox stopped, with a new link.<br>`leaving`: They deleted their account: the day on which it goes, and how to keep it.<br>`going`: An owner deleted their account: the day on which it goes, and that logging in keeps it.<br>`application`: Older service: an application was sent.<br>`action`: Older service: an application needs them.<br>`sent-email`: Older service: an application went by email.<br>`recruiter`: Older service: an employer wrote.<br>`interview-staff`: Older service: an interview, for the team.<br>`pilot-source-failure`: Older service: a source of jobs failed, for the team. |
| `work_id` | text | no | The application of the older service it is about. Points to [delegated_work](#delegated_work).id. |
| `next_at` | text | yes | Not before this time. After a failed try it moves on. |
| `sent_at` | text | no | When it went out. Empty: not yet, or never. |
| `attempts` | integer | yes, else `0` | How often it was tried. After 5 it is given up. |
| `payload_json` | text | no | What the text is made from. Holds: Depends on the kind. access: event, service, purchasedOn, expiresOn. service-mode: mode, by, channel, day. leaving and going: goesOn. Reports: the numbers of the week or month. |
| `bridge_job` | text | no | Its number at the company Gmail, when that sends it. |
| `bridge_lease` | text | no | Which hand-out to the company Gmail this is. |
| `bridge_until` | text | no | Until when this try holds the email. After that another try may take it. |
| `bridge_error` | text | no | Why it did not go out. Not sent: at the start means that it never will. |

### booking_mail

The emails for a booked session, a call or a question, in the way from before crm_jobs. Used only when nothing sends crm_jobs.

- One row: one email.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: As long as the message it belongs to (90 days). One that is 2 days late is thrown away.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the email. |
| `enquiry_id` | text | yes | The message or booking it is about. Points to [public_enquiries](#public_enquiries).id. |
| `kind` | text | yes | For whom. <br>`customer`: The person who wrote.<br>`staff`: The team. |
| `created_at` | text | yes | When it was asked for. |
| `lease_id` | text | no | Who is sending it right now. |
| `lease_until` | text | no | Until when. After that time somebody else may take it. |
| `sent_at` | text | no | When it went out. |
| `enquiry_kind` | text | yes, else `session` | What it is about. <br>`session`: A session request.<br>`contact`: A question.<br>`intro-call`: A booked call.<br>`follow-up`: A follow-up call. |
| `thread_id` | text | no | The number of the conversation in our Gmail. |

### outreach_mails

Emails to people who hire, in the name of a customer. The team looks at them first, then they leave from the customer’s own job mailbox.

- One row: one email to one person.
- Personal data: yes.
- Kept: A year after it was sent, 30 days when it never was. When the customer is deleted the row stays without them and without the text, so that nobody is written to too often.
- On the Database page: HR emails.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the email. |
| `round_id` | text | no | The round it belongs to. Empty: written by hand, a test, or our answer. Points to [outreach_rounds](#outreach_rounds).id. |
| `candidate_id` | text | no | The customer who writes. Empty: deleted since. Points to [candidates](#candidates).id. |
| `contact_id` | text | no | The person who gets it. Points to [hiring_contacts](#hiring_contacts).id. |
| `email` | text | yes | Their address. |
| `company` | text | yes | Their company. |
| `company_key` | text | no | The name of the company in the way names are compared. |
| `site` | text | no | The website of the company. |
| `kind` | text | yes | What it is about. <br>`applied`: An application that was sent.<br>`role`: An open job.<br>`open`: An open application.<br>`answer`: Our answer to their answer.<br>`test`: A test an owner asked for. |
| `step` | integer | yes, else `1` | Which email it is: 0 a test, 1 the first, 2 the follow-up, 3 and more our answers. |
| `known` | integer | yes, else `0` | Is there a reason to write to this company? <br>`0`: No.<br>`1`: Yes: the customer applied there, or the address asks for applications. |
| `match_id` | text | no | The role it is about. Points to [matches](#matches).id. |
| `job_id` | integer | no | The job it is about. Points to [job_finds](#job_finds).id. |
| `parent_id` | text | no | The email it follows or answers. Points to [outreach_mails](#outreach_mails).id. |
| `wording` | integer | no | Which of our wordings it uses, counted from 0. |
| `subject` | text | yes | The subject. Empty once the customer is deleted. |
| `body` | text | yes | The text. Empty once the customer is deleted. |
| `reason` | text | no | Why this person gets it, in words for the team. |
| `cv_id` | text | no | The CV that hangs on it. Points to [candidate_cvs](#candidate_cvs).id. |
| `state` | text | yes, else `planned` | How far it is. <br>`planned`: It goes when its time comes.<br>`held`: A teammate has to look at it first.<br>`sending`: The mailbox has it.<br>`unsure`: We do not know if it went out. A teammate looks into the mailbox.<br>`sent`: It went out.<br>`bounced`: It came back: the address does not work.<br>`stopped`: It does not go out. why says the reason. |
| `why` | text | no | Why it was held or stopped, in words. |
| `not_before` | text | no | Not before this time. |
| `act` | text | no | The number of the hand-out to the mailbox. Only its report counts. |
| `before_json` | text | no | What stood at the person before, to give it back when nothing went out. Holds: last (their last email) and rest (until when they rest). |
| `tries` | integer | yes, else `0` | How often it did not leave. After the third time a teammate has to look at it. |
| `taken_at` | text | no | When the mailbox took it. The limits a day count from here. |
| `sent_at` | text | no | When it went out. |
| `by_hand` | integer | yes, else `0` | Did a teammate send it? <br>`0`: No, the mailbox did.<br>`1`: Yes, by hand. |
| `gmail_id` | text | no | Its number in the customer’s Gmail. |
| `thread_id` | text | no | The number of the conversation there. |
| `rfc_id` | text | no | Its Message-ID. An answer names it. |
| `token` | text | no | The secret word in the link under the email, with which they say no. |
| `answer` | text | no | What they answered. Empty: nothing yet. <br>`stop`: No more emails.<br>`notnow`: Not now. We wait 180 days.<br>`somebody`: We should ask somebody else.<br>`interested`: They are interested.<br>`unclear`: Not clear, a teammate reads it.<br>`away`: An automatic out of office.<br>`left`: They left the company.<br>`bounced`: It did not arrive. |
| `answer_text` | text | no | Their words, at most 700 letters. |
| `answer_from` | text | no | The address and name the answer came from. |
| `answer_at` | text | no | When it came. |
| `answered_by` | text | no | The teammate who decided about it or answered. Empty: nobody yet, or nothing to do. |
| `made_at` | text | yes | When it was written. |
| `changed_by` | text | no | The teammate who wrote or last changed it. |
| `updated_at` | text | yes | When it last changed. |
| `shelf` | text | no | Where the row stands on the Database page. Empty: in use. <br>`archived`: Kept, but left out of the lists the team works with.<br>`deleted`: Not used here: what we wrote to whom cannot be deleted on that page. |
| `shelf_at` | text | no | When it was archived or deleted. |
| `shelf_by` | text | no | The teammate who archived or deleted it. |

### outreach_rounds

A round of emails to people who hire: whom a teammate chose, and whether it runs.

- One row: one round.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: A draft 30 days, others a year, and as long as an email of it that went out is there.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the round. |
| `name` | text | yes | Its name. |
| `state` | text | yes, else `draft` | How far it is. <br>`draft`: Being made. Nothing goes out.<br>`running`: It runs.<br>`stopped`: A teammate stopped it.<br>`done`: All its emails are through. |
| `choice_json` | text | yes | What was chosen. Holds: kind, per (people for each customer), upload, tag, only (chosen people), cv, customers, lead, asked and who (customers), left (who was left out and why), done (how many are planned), bare (our address was missing). |
| `made_by` | text | yes | The teammate who made it. |
| `made_at` | text | yes | When. |
| `started_by` | text | no | The teammate who started it. |
| `started_at` | text | no | When. |
| `stopped_by` | text | no | The teammate who stopped it. |
| `stopped_at` | text | no | When it was stopped, or done. |

### crm_jobs

Short emails and calendar entries the site makes by itself, mostly for the team: a new message, a booked call, a task. The text is written when it goes out, so it is never old.

- One row: one email or calendar entry.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: 30 days after it went.
- On the Database page: Automatic emails.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the row. |
| `kind` | text | yes | What it is. <br>`mail`: An email.<br>`calendar`: Something for our Google calendar. |
| `topic` | text | yes | What it is about. <br>`form-alert`: News for the team: a message, a receipt for the person, an alert of the site, the morning email. dedupe says which.<br>`booking-confirmation`: A call was booked.<br>`booking-reminder`: A call is near.<br>`booking-moved`: A call has a new time.<br>`booking-cancelled`: A call is off.<br>`task-assigned`: A task was given to a teammate.<br>`calendar-create`: Write a call into the calendar.<br>`calendar-move`: Move it there.<br>`calendar-cancel`: Take it out. |
| `ref_id` | text | yes | The row it is about: the message, the call, the task or the chat. |
| `recipient` | text | no | The address it goes to. Empty: the addresses for alerts in the settings. |
| `dedupe` | text | yes | What it is about, in one line. The same line is never made twice. |
| `not_before` | text | yes | Not before this time. |
| `created_at` | text | yes | When it was made. |
| `lease_id` | text | no | Who is sending it right now. |
| `lease_until` | text | no | Until when. After that time somebody else may take it. |
| `attempts` | integer | yes, else `0` | How often it was tried. After 5 it is given up. |
| `done_at` | text | no | When it was done or given up. Empty: it waits. |
| `result` | text | no | What came of it: a few words, or the numbers of the calendar entry as JSON. |
| `error` | text | no | What went wrong. |

### mail_held_counts

How many emails did not go out on a day, because of a limit or a failure.

- One row: one day and one sort of email.
- Personal data: no.
- Kept: For ever. Only numbers.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `day` | text, key | yes | The day in Dublin. |
| `name` | text, key | yes | Which sort. <br>`receipt_capped`: The receipt for a message, over the limit of the day.<br>`alert_capped`: The alert for the team, over the limit of the day.<br>`code_mail_resend_failed`: A log-in code our first sender did not take. |
| `total` | integer | yes, else `0` | How many. |

### job_mailboxes

The Gmail a customer connected, so that we see what employers answer.

- One row: one customer who connected a Gmail.
- Personal data: yes.
- Kept: As long as the account. When the account is deleted, this goes too.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `candidate_id` | text, key | yes | The customer. Points to [candidates](#candidates).id. |
| `address` | text | yes | The Gmail address. It belongs to one customer only. |
| `encrypted_token` | text | yes | What lets us read the mailbox, encrypted. Empty once it is disconnected. |
| `connected_at` | text | yes | When it was last connected. |
| `disconnected_at` | text | no | When it was disconnected, or Google took the permission back. Empty: connected. |
| `can_send` | integer | yes, else `1` | May we send from it? <br>`0`: No, only read.<br>`1`: Yes. Only mailboxes from before 25 December 2026. |

### job_mailbox_states

Somebody is at Google right now to connect their Gmail. It proves that the answer belongs to the question.

- One row: one try.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: Works for 15 minutes. Removed at the next try or the next night.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `state_hash` | text, key | yes | The hash of the random word that goes to Google and back. |
| `candidate_id` | text | yes | The customer. Points to [candidates](#candidates).id. |
| `verifier` | text | yes | The second random word, which Google checks at the end (PKCE). |
| `created_at` | text | yes | When the try began. |

### job_inboxes

The other way to see what employers answer: the customer’s job mailbox sends its mail on to a secret address of ours, and a small helper in that mailbox can send for them.

- One row: one customer.
- Personal data: yes.
- Kept: As long as the account. When the account is deleted, this goes too.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `candidate_id` | text, key | yes | The customer. Points to [candidates](#candidates).id. |
| `secret_hash` | text | no | The hash of the secret part of our address (jobs+...@gradharbour.com). A mail finds its customer by it. |
| `secret_enc` | text | no | The secret part itself, encrypted, to show it to an owner or admin. |
| `key_version` | integer | no | Which of our keys encrypted secret_enc. |
| `made_at` | text | no | When the address was made. |
| `made_by` | text | no | The teammate who made it. |
| `asked_from` | text | no | An unknown mailbox that sent mail on to us. A teammate says if it belongs to the customer. |
| `asked_at` | text | no | When it first did. |
| `proven_from` | text | no | The mailbox a teammate said yes to. |
| `proven_at` | text | no | When. |
| `heard_at` | text | no | When mail last came. |
| `mails` | integer | yes, else `0` | How many mails about applications came. |
| `others` | integer | yes, else `0` | How many other mails came. They were counted and not kept. |
| `confirm_enc` | text | no | What Gmail asks before it sends mail on, encrypted. Shown for a day. Holds: code and link. |
| `confirm_version` | integer | no | Which of our keys encrypted confirm_enc. |
| `confirm_until` | text | no | Until when it is shown. |
| `helper_code_hash` | text | no | The hash of the code that starts the helper. Good once. |
| `helper_code_until` | text | no | Until when that code works: 30 minutes. |
| `helper_key_hash` | text | no | The hash of the helper’s own key. Empty: no helper. |
| `helper_address` | text | no | The mailbox the helper runs in. |
| `helper_version` | text | no | Which version of the helper it is. |
| `helper_since` | text | no | When it was connected. |
| `helper_heard_at` | text | no | When it last asked us for work. |

### job_inbox_ids

Which mails of the last days we have seen, so that the helper only brings the missing ones.

- One row: one mail.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: 5 days.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | A hash of the customer and the number of the mail. |
| `candidate_id` | text | yes | The customer. Points to [candidates](#candidates).id. |
| `heard_at` | text | yes | When we saw it. |

### connect_links

The link in the email with which a customer connects their Gmail. A new email ends the link of the one before.

- One row: one customer.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: The link works 7 days. The row goes 30 days after it was used or ended.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `candidate_id` | text, key | yes | The customer. Points to [candidates](#candidates).id. |
| `token_hash` | text | yes | The hash of the secret in the link. |
| `mail_id` | text | yes | The email with the link. Points to [service_mail](#service_mail).id. |
| `asked_at` | text | yes | When the email was asked for. |
| `asked_by` | text | yes | The teammate who asked, or system. |
| `opened_at` | text | no | When the link was first opened. |
| `wrong_at` | text | no | When they last chose another Gmail than the right one. |
| `used_at` | text | no | When the mailbox was connected with it. |
| `ended_at` | text | no | When it was ended before that. |

## Jobs: the tables

### matches

Jobs that were chosen for one customer. The pages call one a role. A teammate approves it or not, and an approved role goes on to applying (applydesk_queue).

- One row: one job for one customer.
- Personal data: yes.
- Kept: As long as the account. When the account is deleted, this goes too.
- On the Database page: Roles for customers.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the role. Other tables call it match_id. In the older service delegated_work and applications have the same number. |
| `candidate_id` | text | yes | The customer. Points to [candidates](#candidates).id. |
| `company` | text | yes | The employer. |
| `role` | text | yes | The job title. |
| `location` | text | yes | Where the job is. Not stated or Remote when no place was given. |
| `url` | text | yes | The address of the advert. A customer has the same address only once. |
| `notes` | text | yes | A note that came with the role when it was added. The customer can read it. |
| `decision` | text | yes, else `pending` | What was decided. <br>`pending`: Nobody decided yet.<br>`approved`: We apply.<br>`declined`: We do not apply, or the customer stopped it. |
| `created_at` | text | yes | When it was added. |
| `decided_at` | text | no | When it was decided. |
| `withdrawn_at` | text | no | When the customer stopped it themselves. The decision is declined then. |
| `review_cv_id` | text | no | The CV that the team looks at and that goes out. A new CV here takes an approval back. Points to [application_cv_versions](#application_cv_versions).id. |
| `fit_json` | text | no | How well the job fits. Only the team sees it. Holds: score (0 to 100), verdict (a few words) and flags (a list of short reasons). |
| `closed_at` | text | no | When the job closed, or was taken off the list, before anybody applied. A closed role cannot be approved. |
| `closed_reason` | text | no | Why it is closed, in words. |
| `source` | text | no | Where it was found, such as Greenhouse, Workday or LinkedIn. Jobs found: a teammate took it from the jobs of Scrape Studio (job_finds). |
| `decline_reason` | text | no | Why the team declined it. ApplyJet puts similar jobs lower. <br>`level`: Wrong level.<br>`field`: Wrong kind of role.<br>`location`: Wrong place.<br>`employer`: Not this employer.<br>`pay`: Pay too low.<br>`permission`: The advert’s words about the right to work.<br>`language`: Needs another language.<br>`other`: Something else. |
| `run_id` | text | no | The run of ApplyJet that added it. Points to [engine_runs](#engine_runs).id. |
| `eval_json` | text | no | Why it fits, point by point. Only the team sees it. Holds: rows (need, weight, fit, proof), gaps, lead (what to begin with), confidence, real (is it a real advert), at and runId. |

### match_decision_events

The history of the decisions about roles. The database writes it by itself (trigger match_decision_event), no code does.

- One row: one decision.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: As long as the account. When the account is deleted, this goes too.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | integer, key | yes | Counts up. |
| `match_id` | text | yes | The role. Points to [matches](#matches).id. |
| `candidate_id` | text | yes | The customer. Points to [candidates](#candidates).id. |
| `decision` | text | yes | What was decided. <br>`approved`: We apply.<br>`declined`: We do not apply.<br>`withdrawn`: The customer stopped it. |
| `occurred_at` | text | yes | When. |

### applications

Roles that were applied for, and how each application stands.

- One row: one application, at most one for each role.
- Personal data: yes.
- Kept: As long as the account. When the account is deleted, this goes too.
- On the Database page: Applications.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the application. |
| `match_id` | text | yes | The role. Points to [matches](#matches).id. |
| `status` | text | yes | How it stands. <br>`submitted`: Sent, no answer yet.<br>`interview`: The employer wants to meet or test the customer.<br>`offer`: The customer got an offer.<br>`rejected`: The employer said no.<br>`withdrawn`: The customer does not want it any more. |
| `notes` | text | yes | The newest note of the team. All notes stand in role_notes. |
| `evidence_url` | text | yes | A web address that proves it was sent. Empty text: none. |
| `created_at` | text | yes | When it was recorded here. |
| `updated_at` | text | yes | When it was last changed. |
| `cv_version_id` | text | no | The CV that was sent. Points to [application_cv_versions](#application_cv_versions).id. |
| `submitted_on` | text | no | The day it was sent. |
| `first_interview_at` | text | no | When it first came to an interview. |
| `first_offer_at` | text | no | When it first came to an offer. |
| `follow_up_on` | text | no | The next day to ask the employer how it stands. Empty: none planned. |
| `cover_letter` | integer | no | Did a cover letter go with it? Empty: not recorded. <br>`0`: No.<br>`1`: Yes. |
| `recorded_by` | text | no | The teammate who recorded it. Empty: the customer, a program, or a row from before this column. |
| `offer_terms` | text | no | What the employer offers, in words. |
| `offer_until` | text | no | The day the customer has to answer by. The database makes a task for the team from it (offer- and the number). |
| `followed_up_at` | text | no | When somebody last asked the employer. |
| `followed_up_by` | text | no | Who did. |

### application_status_events

The history of every application: each change of its status. The database writes it by itself (trigger application_status_event), no code does.

- One row: one change of status.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: As long as the account. When the account is deleted, this goes too.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | integer, key | yes | Counts up. |
| `application_id` | text | yes | The application. Points to [applications](#applications).id. |
| `status` | text | yes | What it changed to. <br>`submitted`: Sent.<br>`interview`: Interview or test.<br>`offer`: Offer.<br>`rejected`: The employer said no.<br>`withdrawn`: The customer does not want it any more. |
| `occurred_at` | text | yes | When. |

### application_updates

What an employer said about an application, as a short entry. Read from the customer’s job mailbox, or typed by the team.

- One row: one answer or piece of news.
- Personal data: yes.
- Kept: As long as the account. When the account is deleted, this goes too.
- On the Database page: Employer updates.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the entry. |
| `application_id` | text | yes | The application. Points to [applications](#applications).id. |
| `candidate_id` | text | yes | The customer. Points to [candidates](#candidates).id. |
| `source` | text | yes | Where it comes from. <br>`email`: An email in the job mailbox, read by the site or by an agent.<br>`team`: A teammate typed it. |
| `category` | text | yes | What it says. <br>`received`: They have the application.<br>`assessment`: A test or task.<br>`interview`: An interview.<br>`offer`: An offer.<br>`rejection`: A no.<br>`info`: They ask for something, or anything else. |
| `sender` | text | no | Who sent it. |
| `subject` | text | no | The subject of the email. |
| `received_at` | text | yes | When it came to the customer. |
| `record_key` | text | no | A hash of the email, so that the same one is never taken twice. Empty: typed by the team. |
| `added_by` | text | yes | Who added it: a teammate, agent: and a name, or the rules of the site. |
| `created_at` | text | yes | When it was added. |
| `meeting_json` | text | no | The interview the email speaks of. Holds: start, end, noEnd (nobody said how long), timeZone, format, location, link, with, deadline and state (confirmed, moved or cancelled). |

### role_adverts

The text of the advert, as it was when the CV was written, or as a person of the team pasted it. Only the team sees it. It is left out of the backups.

- One row: one role whose advert was sent.
- Personal data: no.
- Kept: As long as the role.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `match_id` | text, key | yes | The role. Points to [matches](#matches).id. |
| `body` | text | yes | The text, up to 60,000 letters. |
| `agent` | text | yes | The agent that sent it, the email of the person of the team who pasted it, or browser: and the name of the computer whose browser read the page. |
| `read_at` | text | yes | When the advert was read. |

### role_notes

Every note of the team about a role. applications and applydesk_queue only hold the newest one, so the database copies the old one to here before it is replaced.

- One row: one note.
- Personal data: yes.
- Kept: As long as the role.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the note. |
| `match_id` | text | yes | The role. Points to [matches](#matches).id. |
| `candidate_id` | text | yes | The customer. Points to [candidates](#candidates).id. |
| `kind` | text | yes | Where the note stood. <br>`application`: At the application.<br>`queue`: At the role in ApplyJet. |
| `body` | text | yes | The note, up to 1,000 letters. |
| `written_by` | text | yes, else empty | Who wrote it. Empty text: not known, the note is older than this table. |
| `created_at` | text | yes | When. |

### interview_pages

The page that prepares a customer for an interview. The customer sees it once a teammate has shown it.

- One row: one role with such a page.
- Personal data: yes.
- Kept: As long as the role.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `match_id` | text, key | yes | The role. Points to [matches](#matches).id. |
| `candidate_id` | text | yes | The customer. Points to [candidates](#candidates).id. |
| `page_json` | text | yes | The page. Holds: questions, examples, ask and know. Each is a text with one point on a line. |
| `version` | integer | yes, else `1` | Goes up at every save. |
| `written_at` | text | yes | When a program wrote it, or a teammate began it. |
| `updated_by` | text | no | The teammate who last changed it. Empty: nobody has. |
| `updated_at` | text | yes | When it was last changed. |
| `shown_by` | text | no | The teammate who showed it to the customer. |
| `shown_at` | text | no | When it was shown. Empty: the customer does not see it. |

### form_questions

Questions of an employer’s form that no saved answer covers, and the answers. Never a password, a code or a number of somebody’s papers.

- One row: one question of the form of one role.
- Personal data: yes.
- Kept: As long as the role. An open question goes when the form does not ask it any more.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the question. |
| `candidate_id` | text | yes | The customer. Points to [candidates](#candidates).id. |
| `match_id` | text | yes | The role. Points to [matches](#matches).id. |
| `ask_key` | text | yes | What it is about, such as country. Else w: and the words of the question in small letters. The same key is the same question. |
| `question` | text | yes | The question as the form words it. |
| `kind` | text | yes | How it is answered. <br>`choice`: Choose one.<br>`choices`: Choose one or more.<br>`tick`: One box to tick or leave.<br>`consent`: A consent. It can only be given.<br>`text`: A short text.<br>`long`: A long text.<br>`number`: A number.<br>`date`: A day.<br>`live`: Not used: no code writes it. |
| `options_json` | text | yes, else `[]` | What can be chosen. Holds: A list of the answers the form offers. |
| `keep` | integer | yes, else `0` | Is the answer used for later forms of this customer? While it is open: may it be? <br>`0`: No, only for this role.<br>`1`: Yes. |
| `asked_at` | text | yes | When the form asked it. |
| `answer` | text | no | The answer. Several choices stand on lines of their own. Empty: still open. |
| `answered_by` | text | no | The teammate who answered. AI: the AI found it in the confirmed facts. |
| `answered_at` | text | no | When it was answered. |
| `missed` | text | no | What was typed into the list of the page and is not in it, such as a town. Empty: nothing was. |

### job_finds

Open jobs that Scrape Studio found on the employers’ own websites. They belong to no customer until a teammate puts one on a list. The text of the advert is not kept.

- One row: one advert.
- Personal data: no.
- Kept: 7 days after the employer last showed it, or as long as the team chose on the page Jobs found. The nightly cleaning removes it. A job that stands on a customer’s list stays longer.
- On the Database page: Jobs found.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | integer, key | yes | Counts up, and is never used twice. |
| `link` | text | yes | The address of the advert in the way jobs are compared. The same advert is never here twice. |
| `studio_id` | text | yes | The list it stands on (scrape_sources.board), a colon and its number there. |
| `title` | text | yes | The job title. |
| `company` | text | yes | The employer. |
| `company_site` | text | no | The website of the employer. |
| `place` | text | no | The place as the employer wrote it. |
| `mode` | text | no | Not used any more. way says it now. |
| `type` | text | no | Not used any more. terms says it now. |
| `pay` | text | no | The pay in the employer’s words, only where no sum could be read. |
| `department` | text | no | The department. |
| `url` | text | yes | The address of the advert. |
| `apply_url` | text | no | The address of the form, where it is another one. |
| `posted_on` | text | no | The newest day it was posted. |
| `valid_until` | text | no | The last day to apply. |
| `found_on` | text | no | The name of the system the employer uses, such as Greenhouse. |
| `system` | text | no | The same name in small letters, to compare. |
| `agency` | integer | yes, else `0` | Is it an agency that looks for somebody else? <br>`0`: No, the employer itself.<br>`1`: Yes. |
| `fresh_on` | text | yes | The day it was posted or, when that is not known, first seen. The lists show the newest first. |
| `checked_at` | text | no | When the advert was last opened and still there. |
| `title_words` | text | yes | The title in small letters without accents, for searching. |
| `more_words` | text | yes | Company, department and place in the same way, for searching. |
| `status` | text | yes, else `open` | Is it open? <br>`open`: Yes.<br>`closed`: The employer closed it.<br>`dropped`: Taken out by us: its days are over, the employer’s list does not have it any more, or our rules leave it out. It goes in the next night. |
| `closed_at` | text | no | When it was closed or dropped. |
| `closed_reason` | text | no | Why, in words. |
| `sent_by` | text | yes | Who sent it: Scrape Studio, or the name of the agent. |
| `received_at` | text | yes | When it first came. |
| `updated_at` | text | yes | When it last changed. |
| `listed_at` | text | no | When the employer’s list last showed it. |
| `level` | text | no | The level, read from the title and the advert. <br>`intern`: Internship.<br>`graduate`: For graduates.<br>`junior`: Junior.<br>`mid`: Some years of work.<br>`senior`: Senior.<br>`lead`: Leads others.<br>`head`: Head of a department or higher. |
| `needs_language` | text | no | The languages of speaks as a plain list, for searching. |
| `written_in` | text | no | The language the advert is written in, as a code such as en. |
| `visa` | text | no | What the advert says about a visa. Empty: nothing. <br>`offers`: The employer helps with a visa.<br>`refuses`: The employer does not. |
| `more_json` | text | no | Things another Scrape Studio said that this site does not know yet. Holds: Names with short values. Never something about a person. |
| `country` | text | no | Codes of the countries with a space between, such as GB IE. EU: from home anywhere in Europe. WW: anywhere. Empty text: it does not say. NULL: not worked out yet. |
| `way` | text | no | Where the work is done. NULL: the advert was not opened yet. <br>`remote`: From home.<br>`hybrid`: Partly from home.<br>`office`: At the workplace.<br>empty: The advert does not say. |
| `terms` | text | no | The kind of contract: full, part, perm, contract or intern, more than one with a space between. Empty text: the advert does not say. |
| `first_on` | text | no | The first day it was posted. |
| `reposted_on` | text | no | The day it was posted again. Empty: never. |
| `speaks` | text | no | Languages the job needs. de fr/nl is German, and French or Dutch. xx is one the advert does not name. Empty text: none. NULL: not read yet. |
| `speaks_plus` | text | no | Languages that are only a plus, written the same way. |
| `pay_low` | real | no | The lowest pay as a number. |
| `pay_high` | real | no | The highest pay. The same as pay_low when there is one sum. |
| `pay_money` | text | no | The currency in three letters, such as EUR. |
| `pay_per` | text | no | What the pay is for. <br>`hour`: An hour.<br>`day`: A day.<br>`week`: A week.<br>`month`: A month.<br>`year`: A year. |
| `shelf` | text | no | Where the row stands on the Database page. Empty: in use. <br>`archived`: Not used for jobs.<br>`deleted`: An owner took it off the list. It stays away as long as the employer shows it, and can be put back until its days are over. |
| `shelf_at` | text | no | When it was archived or deleted. |
| `shelf_by` | text | no | The teammate who archived or deleted it. |

### job_fits

Which found job suits which customer. Only the team sees it. A job that was skipped keeps its row, so it is not suggested again.

- One row: one job and one customer.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: As long as the job. A suggestion also goes when the job closes or fits no more.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `candidate_id` | text, key | yes | The customer. Points to [candidates](#candidates).id. |
| `job_id` | integer, key | yes | The found job. Points to [job_finds](#job_finds).id. |
| `score` | integer | yes | How well it fits, 0 to 100. |
| `why_json` | text | yes, else `[]` | Why. Holds: A list of short reasons, such as Title fits. |
| `state` | text | yes, else `suggested` | What the team did with it. <br>`suggested`: Nothing yet.<br>`added`: Put on the customer’s list.<br>`skipped`: Not for this customer.<br>`undone`: Put on the list and taken off again. |
| `match_id` | text | no | The role it became. Points to [matches](#matches).id. |
| `batch_id` | text | no | The same for all jobs that were added in one go, so that they can be taken off in one go. |
| `changed_by` | text | yes | Who changed it last: a teammate, an agent, or system. |
| `created_at` | text | yes | When it was first suggested. |
| `updated_at` | text | yes | When it last changed. |
| `own_order` | integer | no | The place that the team gave to this job by hand, from 1. It takes it along onto the list. Empty: the best goes first. |

### job_searches

Searches that the team keeps on the page Jobs found.

- One row: one search.
- Personal data: no.
- Kept: Until a teammate takes it off.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | integer, key | yes | Counts up. |
| `query` | text | yes | The search as it stands in the address, such as q=sales&in=IE&way=remote. |
| `made_by` | text | yes | The teammate who keeps it. |
| `made_at` | text | yes | When. |

### scrape_requests

What the team asks Scrape Studio to look for. Never something about a customer: a request with the name of one is refused.

- One row: one request.
- Personal data: no.
- Kept: A finished one goes after as many days as a found job is kept. One that repeats stays until it is cancelled.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | integer, key | yes | Counts up. |
| `kind` | text | yes | What to look for. <br>`project`: Read the lists of all employers.<br>`employer`: Read one employer.<br>`search`: Look for job titles and places.<br>`contacts`: Look for people who hire. |
| `value` | text | yes, else empty | The website of the employer, or the job titles in short. |
| `place` | text | yes, else empty | The places in short. |
| `state` | text | yes, else `waiting` | How far it is. <br>`waiting`: Nobody took it yet.<br>`taken`: Scrape Studio works on it. Not heard of for a day: it waits again.<br>`done`: Finished.<br>`failed`: It did not work. message says why.<br>`cancelled`: A teammate cancelled it. |
| `message` | text | no | What Scrape Studio says about it. |
| `found` | integer | no | How many it found. |
| `asked_by` | text | yes | The teammate who asked. |
| `asked_at` | text | yes | When. |
| `taken_at` | text | no | When it was last taken. |
| `done_at` | text | no | When it was finished. |
| `ask_json` | text | no | The whole request. Empty: value and place say all. Holds: For jobs: titles, places, levels, ways, skills, skip, languages, employers and more. For people: roles, companies, places and most. |
| `repeat` | text | no | Does it come back by itself? Empty: no. <br>`morning`: Weekdays at 6:30, Irish time.<br>`twice`: Weekdays at 6:30 and 13:00. |
| `next_at` | text | no | When it comes back. |
| `progress_done` | integer | no | How many of its parts are done. |
| `progress_total` | integer | no | How many parts there are. |
| `progress_at` | text | no | When that was last said. |
| `jobs_json` | text | no | The jobs it found. Holds: A list of numbers of job_finds. |

### scrape_sources

The employers whose list of jobs Scrape Studio reads.

- One row: one public list of an employer.
- Personal data: no.
- Kept: For good. Nothing removes a row, a list is only switched off.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `board` | text, key | yes | The system, a colon and the name of the list there, such as greenhouse:acme. |
| `name` | text | yes | The name of the employer. |
| `site` | text | no | Their website. Nothing: nobody looked for it yet. An empty text: it was looked for, and none was found. |
| `agency` | integer | yes, else `0` | Is it an agency? <br>`0`: No.<br>`1`: Yes. |
| `chosen` | integer | yes, else `0` | Did we pick it? <br>`0`: No, Scrape Studio found it.<br>`1`: Yes, or it is in the list the site began with. It is read first. |
| `state` | text | yes, else `on` | Is it read? <br>`on`: Yes.<br>`off`: No. |
| `added_by` | text | no | Who added it: Scrape Studio, or a teammate. |
| `added_at` | text | yes | When. |
| `changed_by` | text | no | The teammate who last switched it on or off. |
| `read_at` | text | no | When it was last read. |
| `tried_at` | text | no | When it was last tried. Empty: it is read in the next run. |
| `jobs` | integer | no | How many open jobs it had. |
| `problem` | text | no | What went wrong the last time, in words. |
| `misses` | integer | yes, else `0` | How often in a row it could not be read. |
| `blank` | integer | yes, else `0` | How often in a row the list was gone or strange. After a few times it is switched off by itself. |

## Files: the tables

### candidate_cvs

The customer’s own CV: the PDF they sent us. Only the newest one is kept. The file is candidate-cvs/ and the number of this row.

- One row: one customer who sent a CV.
- Personal data: yes.
- Kept: Until a new one takes its place, or the account is deleted. The old file is removed within minutes.
- On the Database page: Customers’ own CVs.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `candidate_id` | text, key | yes | The customer. Points to [candidates](#candidates).id. |
| `id` | text | yes | The number of the CV, and the name of its file. |
| `filename` | text | yes | The name of the file as the customer sent it. |
| `bytes` | integer | yes | Its size in bytes, at most 5 MB. |
| `created_at` | text | yes | When it was sent. |

### application_cv_versions

The CVs that were written for one role. The file is candidate-cvs/ and the number of this row. Once the application is recorded nothing here changes any more.

- One row: one CV for one role. A role can have several.
- Personal data: yes.
- Kept: As long as the account, as the proof of what was sent.
- On the Database page: CVs we wrote.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the CV, and the name of its file. |
| `candidate_id` | text | yes | The customer. Points to [candidates](#candidates).id. |
| `match_id` | text | yes | The role it was written for. Points to [matches](#matches).id. |
| `filename` | text | yes | The name of the PDF. |
| `bytes` | integer | yes | Its size in bytes, at most 5 MB. |
| `created_at` | text | yes | When it came. |
| `ats_score` | integer | no | Its score, 0 to 100. ats_kind says which score. |
| `ats_missing_json` | text | no | What is missing. Holds: A list of words of the advert that the CV does not have. |
| `sha256` | text | no | The hash of the PDF. It proves that the file that was sent is the one that was approved. |
| `ats_kind` | text | no | Which score it is. <br>`ats-hound`: How many of the advert’s words are in the CV, by the scorer ATS Hound.<br>`requirements`: The share of the employer’s listed needs that are in the CV, from the older service. |
| `ats_detail_json` | text | no | The report of the scorer. Only the team sees it. Holds: technical, abilities, other, title, degree, audit, pages, humanize, scorer, rules, goal, keywords, matched, checks, and writer: the numbers of the writer’s rules. |
| `docx_key` | text | no | The name of the Word copy in the file store. Empty: there is none. |
| `docx_filename` | text | no | The name of the Word copy. |
| `docx_bytes` | integer | no | Its size in bytes, at most 2 MB. |
| `docx_sha256` | text | no | Its hash. |
| `cover_letter_text` | text | no | The text of the cover letter that belongs to it. |
| `run_id` | text | no | The run of ApplyJet that wrote it. Points to [engine_runs](#engine_runs).id. |
| `order_id` | integer | no | The order it was written for. Empty: the daily work. Only that counts for the daily limit. Points to [engine_orders](#engine_orders).id. |
| `made_json` | text | no | What it was made with. Empty: an older one. Only the team sees it. Holds: by (tool, person or site). For tool also app (its version), template (id, name), own (how many values are the customer’s), values, edited and layout. |
| `files_checked` | integer | yes, else `0` | Did the site open its files and find no trace of a program in them? <br>`0`: Not checked, or something was found.<br>`1`: Yes. |
| `facts_wrong` | text | no | What it says about a job that the confirmed facts do not say, in one sentence for the team. It goes to nobody then. Empty: nothing, or its words are not kept. |

### cv_papers

What stands beside a CV that was written for a role: the cover letter as files, the words of the CV, and what would make it better. Only the team sees it.

- One row: one CV that has something of this.
- Personal data: yes.
- Kept: As long as the CV.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `version_id` | text, key | yes | The CV. Points to [application_cv_versions](#application_cv_versions).id. |
| `candidate_id` | text | yes | The customer. Points to [candidates](#candidates).id. |
| `letter_docx_name` | text | no | The name of the letter as a Word file. Empty: there is none. |
| `letter_docx_bytes` | integer | no | Its size in bytes. |
| `letter_docx_sha256` | text | no | Its hash. |
| `letter_pdf_name` | text | no | The name of the same letter as PDF. Empty: there is none. |
| `letter_pdf_bytes` | integer | no | Its size in bytes. |
| `letter_pdf_sha256` | text | no | Its hash. |
| `source_text` | text | no | The words of the CV, line by line. When a teammate changes them, a new CV is made. |
| `gains_json` | text | no | What would raise the score most. Holds: A list of up to 5: what, points and kind (skill, ability, word, title or degree). |
| `weak_json` | text | no | Lines that could say more. Holds: A list of up to 12: line and tip. |
| `updated_at` | text | yes | When it was last changed. |

### cv_templates

Our own looks for a CV. The looks that come with the site are not here. Which one a customer uses stands in their settings (engine_settings, resume.template; a second and a third format in gh.format_2 and gh.format_3).

- One row: one look.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: Until an owner or admin deletes it, which only works while nobody uses it.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | own- and a random number. |
| `candidate_id` | text | no | The only customer who can use it. Empty: everybody can. Points to [candidates](#candidates).id. |
| `name` | text | yes | Its name. |
| `values_json` | text | yes | The look. Holds: A value for each setting of the look, by the name of the setting. |
| `version` | integer | yes, else `1` | Goes up at every save. |
| `archived_at` | text | no | When it was archived. Who uses it keeps it, and nobody new can choose it. |
| `created_by` | text | yes | Who made it. |
| `created_at` | text | yes | When. |
| `updated_by` | text | yes | Who changed it last. |
| `updated_at` | text | yes | When it was last changed. |

### cv_cleanup

A note about PDFs that may have to be removed from the file store. It is written before a file is saved, and taken out once the CV has its row. So no file is left behind when something breaks.

- One row: one file.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: Minutes. The file goes, and then the row.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The name of the file, without candidate-cvs/. |
| `candidate_id` | text | yes | The customer. Points to [candidates](#candidates).id. |
| `created_at` | text | yes | When the note was written. |
| `ready` | integer | yes, else `0` | May the file go now? <br>`0`: It is just being saved. If its CV has no row after 15 minutes, it goes.<br>`1`: Yes, it is replaced or was deleted. |

### service_file_deletions

Files of deleted accounts that still have to be removed from the file store: the PDF, the Word copy and the letters. There is no customer in it any more.

- One row: one CV.
- Personal data: no.
- Kept: Until the files are gone, up to 100 in one go.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `file_id` | text, key | yes | The number of the CV. |
| `requested_at` | text | yes | When the account was deleted. |

## Team: the tables

### staff_tasks

The tasks of the team. People make them, and the site makes its own, for example when a customer has to be asked something.

- One row: one task.
- Personal data: yes.
- Kept: As long as nobody deletes it. Deleted on the Database page, it goes after 30 days in the bin. When a customer is deleted the task stays without them.
- On the Database page: Tasks.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the task. Some tasks of the site have a name instead, such as offer- and the number of the application, so that they are made only once. |
| `project_id` | text | no | Not used any more: always empty. Points to [staff_projects](#staff_projects).id. |
| `title` | text | yes | What to do. |
| `notes` | text | no | More about it. |
| `status` | text | yes, else `todo` | How far it is. <br>`todo`: To do.<br>`doing`: Somebody works on it.<br>`waiting`: It waits for somebody else.<br>`done`: Done. |
| `priority` | text | yes, else `normal` | How soon. <br>`low`: It can wait.<br>`normal`: Normal.<br>`high`: Soon.<br>`urgent`: At once. |
| `assignee_email` | text | no | The teammate who has it. Empty: it is with who looks after the customer (candidates.lead_email), else with everybody. |
| `due_on` | text | no | The day it should be done. |
| `contact_email` | text | no | The address of the person it is about, where that person is no customer or the task was made from a contact. |
| `enquiry_id` | text | no | The website message it is about. Points to [public_enquiries](#public_enquiries).id. |
| `checklist` | text | yes, else `[]` | Small steps to tick. Holds: A list of up to 30: text and done. |
| `position` | real | yes, else `0` | The place in its column on the board. Lower stands higher. |
| `created_by` | text | yes | Who made it: a teammate, applydesk or automation for the site. |
| `created_at` | text | yes | When it was made. |
| `updated_at` | text | yes | When it was last changed. |
| `done_at` | text | no | When it was done. |
| `candidate_id` | text | no | The customer it is about. Points to [candidates](#candidates).id. |
| `match_id` | text | no | The role it is about. Points to [matches](#matches).id. |
| `given_by` | text | no | Who gave it to the teammate. Empty: nobody did. |
| `done_by` | text | no | Who did it. Empty: the site closed it. |
| `shelf` | text | no | Where the row stands on the Database page. Empty: in use. <br>`archived`: Kept, but left out of the lists the team works with.<br>`deleted`: In the bin: out of every list. It can be put back for 30 days, then it is removed. |
| `shelf_at` | text | no | When it was archived or deleted. |
| `shelf_by` | text | no | The teammate who archived or deleted it. |

### staff_task_comments

What teammates wrote under a task.

- One row: one comment.
- Personal data: yes.
- Kept: As long as the task.
- On the Database page: inside Tasks.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the comment. |
| `task_id` | text | yes | The task. Points to [staff_tasks](#staff_tasks).id. |
| `author_email` | text | yes | The teammate who wrote it. |
| `body` | text | yes | The text. |
| `created_at` | text | yes | When. |

### staff_projects

Not used any more. Projects held tasks together. No code makes, changes or shows one; only the deletion of an account still looks for the name of the customer in it.

- One row: one project.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: Nothing removes it.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the project. |
| `name` | text | yes | Its name. |
| `description` | text | no | What it was about. |
| `owner_email` | text | no | The teammate who led it. |
| `status` | text | yes, else `active` | How it stood. <br>`active`: Going on.<br>`paused`: Paused.<br>`done`: Finished. |
| `due_on` | text | no | The day it should be done. |
| `created_by` | text | yes | Who made it. |
| `created_at` | text | yes | When it was made. |
| `updated_at` | text | yes | When it was last changed. |

### staff_activity

The log: every important thing that a customer, a teammate, an agent, the site or a visitor did. Nobody can change it. The notices of the bell are made from it by the database.

- One row: one thing that was done.
- Personal data: yes.
- Kept: A year. When an account is deleted the lines stay, with deleted-account instead of the person.
- On the Database page: Activity log.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | integer, key | yes | Counts up. The older, the lower. |
| `actor_id` | text | yes | The number of the account that did it, or the name of the agent or part of the site. |
| `actor_email` | text | yes | The address or name of who did it. |
| `action` | text | yes | What was done, in words, such as Created task. |
| `subject_id` | text | yes | What it was done to: the number of the record, or a word. The action says of which kind. |
| `occurred_at` | text | yes | When. |
| `tracking_id` | text | no | The number to quote, such as T261230-1A2B3C4D: the day and 8 characters. |
| `actor_kind` | text | yes, else `staff` | Who did it. <br>`customer`: A customer.<br>`staff`: A teammate.<br>`agent`: ApplyJet or another agent.<br>`system`: The site by itself.<br>`visitor`: Somebody who is not logged in. |
| `candidate_id` | text | no | The customer whose data it is about. Points to [candidates](#candidates).id. |
| `details` | text | no | More about it. Holds: Depends on the action, such as from and to. At most 4,000 letters: longer ones only say truncated. |

### staff_people

What a teammate set for themselves, or an owner for them: days away, how many roles a day, the morning email, the order of the menu. Without a row the values for everybody hold.

- One row: one teammate who has at least one value of their own.
- Personal data: yes.
- Kept: For good.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `email` | text, key | yes | The teammate. |
| `away_from` | text | no | The first day they are away. Empty: not away. |
| `away_until` | text | no | The last day they are away. |
| `cover_email` | text | no | Who does their work in that time. Empty: the shared list. |
| `daily_limit` | integer | no | How many roles a day they get. 0: no limit. Empty: as for everybody. |
| `daily_mail` | integer | no | Do they get the morning email? Empty: as for everybody. <br>`0`: No.<br>`1`: Yes. |
| `version` | integer | yes, else `1` | Goes up at every save. |
| `updated_by` | text | yes | Who changed it last. |
| `updated_at` | text | yes | When it was last changed. |
| `menu` | text | no | The names of the pages in the order they put them, with commas. Empty: the usual order. |
| `animal` | text | no | The animal they chose as their picture. Empty: the first letters of their name. |

### staff_notices

The lines of the bell: what somebody else did that this teammate wants to know. Most are written by the database itself when a line of the log or a message comes. The words are made when they are read.

- One row: one line for one teammate, or one piece of news (with an empty address).
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: 60 days, or until the teammate leaves.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | integer, key | yes | Counts up. |
| `email` | text | yes | Whose bell it is. Empty text: this row holds the text of a piece of news. |
| `kind` | text | yes | What happened. <br>`given`: Work was given to them.<br>`taken`: Work was taken from them.<br>`day`: Their work got another day.<br>`comment`: Somebody wrote under their task.<br>`done`: What they gave to somebody is done.<br>`message`: A customer of theirs wrote.<br>`interview`: A customer of theirs has an interview.<br>`news`: An owner or admin wrote to the team. |
| `ref_kind` | text | yes, else empty | What it is about: role, support (a message of a customer), website, call, chat, customer, task or work (all of somebody’s work). For an interview: confirmed, moved or cancelled. |
| `ref_id` | text | no | The number of that record. For news: the row that holds the text. Empty: it is about several. |
| `candidate_id` | text | no | The customer. Empty: none, or several. Points to [candidates](#candidates).id. |
| `many` | integer | yes, else `1` | How many it is about. |
| `due_on` | text | no | The day of the work or the interview. |
| `by_email` | text | yes, else empty | Who did it. Empty text: a customer or the site. |
| `created_at` | text | yes | When. |
| `read_at` | text | no | When the teammate read it. Empty: new. |
| `title` | text | no | News only: the title. |
| `body` | text | no | News only: the text. |

### push_devices

Phones and computers of owners and admins that get an alert. The alert itself holds no words, the device fetches them.

- One row: one browser on one device.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: Until the teammate turns it off, or the device says that it is gone.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the device. |
| `email` | text | yes | The teammate. |
| `endpoint` | text | yes | The address at the maker of the browser where alerts are sent to. |
| `label` | text | yes | What it is called, such as Chrome on Android. |
| `added_at` | text | yes | When it was turned on. |
| `worked_at` | text | no | When an alert last went through. Written, but no page shows it. |

### staff_alerts

How an owner or admin hears that a form waits for a person, and of what: by email, and on Telegram. Who has no row hears of everything by email. Their phones are in push_devices.

- One row: one teammate.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: For good. Only owners and admins of that moment get an alert, whatever stands here.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `email` | text, key | yes | The teammate. |
| `mail` | integer | yes, else `1` | Do they want emails? <br>`0`: No.<br>`1`: Yes. |
| `mail_day` | text | no | The day of the last email (UTC). |
| `mails` | integer | yes, else `0` | How many emails went on that day. There is a most for each day. |
| `hear_check` | integer | yes, else `1` | Do they want to hear of a step that only a person does, such as a human check? <br>`0`: No.<br>`1`: Yes. |
| `hear_question` | integer | yes, else `1` | Do they want to hear of a form that asks a question? <br>`0`: No.<br>`1`: Yes. |
| `hear_ready` | integer | yes, else `1` | Do they want to hear of a form that is ready to submit? <br>`0`: No.<br>`1`: Yes. |
| `telegram_chat` | text | no | The number of their chat with our bot on Telegram. Empty: not connected. |
| `telegram_name` | text | no | What Telegram calls them, so that they see which chat it is. |
| `telegram_since` | text | no | Since when Telegram is connected. |
| `telegram_code` | text | no | The fingerprint of the code in the link that connects Telegram. Good once, for a quarter of an hour. |
| `telegram_code_at` | text | no | When that link was made. |

### booking_access

Who may open Operations, and how much of it. The owners are not here: they stand in the site’s settings at Cloudflare (GRADHARBOUR_OWNER_EMAIL).

- One row: one teammate, also one who left.
- Personal data: yes.
- Kept: For good, so that it is known who had which access.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `email` | text, key | yes | The teammate. |
| `enabled` | integer | yes | May they in? <br>`0`: No, they left.<br>`1`: Yes. |
| `updated_at` | text | yes | When it was last changed. |
| `role` | text | yes, else `bookings` | How much they may do. <br>`bookings`: Website messages, WhatsApp chats and their own tasks, or only applications when access says so.<br>`admin`: Everything but what only an owner may do. |
| `granted_by` | text | no | The owner who last changed it. |
| `access` | text | yes, else empty | A smaller part. <br>empty: As role says.<br>`applications`: Only the applications that were given to them. |

## Log-in: the tables

### account_sessions

Who is logged in now, customers and teammates alike. A browser holds a random cookie; here stands only its hash.

- One row: one browser that is logged in.
- Personal data: yes.
- Kept: 12 hours. It goes at log-out, at the next log-in of the same browser, and for an email account when the password is changed.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `token_hash` | text, key | yes | The hash of the cookie. The cookie itself is nowhere in the database. |
| `account_id` | text | yes | Who it is. The number belongs to the way they signed in, so it can differ from candidates.id when the same email signed in another way before. Points to [candidates](#candidates).id. |
| `email` | text | yes | The address they signed in with. |
| `name` | text | yes | The name shown at the top of the page. |
| `expires_at` | text | yes | Until when the log-in is good. |

### account_login_attempts

A log-in with Google that was begun and not finished yet. It proves that the answer of Google belongs to the same browser.

- One row: one log-in on its way to Google.
- Personal data: no.
- Kept: 10 minutes. It goes when it is used, or when the next log-in begins.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `state_hash` | text, key | yes | The hash of the number that stands in the cookie of the browser. |
| `verifier` | text | yes | The secret of this one log-in. Only somebody who has it can use the code of Google. |
| `nonce` | text | yes | A number Google has to give back. |
| `destination` | text | yes | Where to go afterwards. <br>`/dashboard`: The page of a customer.<br>`/staff`: Operations. |
| `expires_at` | text | yes | Until when it can be finished. |

### account_email_codes

A code of 6 digits we sent by email, to prove a new address or to set a new password. The new password waits here, sealed, until the code is typed in.

- One row: one code that was sent.
- Personal data: yes.
- Kept: The code works for 10 minutes and 5 tries. The row goes when it is used, or after a day.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `token_hash` | text, key | yes | The hash of the cookie of the browser that asked. The code works only there. |
| `email` | text | yes | The address the code went to. |
| `code_hash` | text | yes | The code, sealed. It cannot be read out of the database. |
| `tries` | integer | yes, else `0` | How many wrong codes were typed in. |
| `created_at` | text | yes | When it was sent. |
| `expires_at` | text | yes | Until when it works. |
| `purpose` | text | yes, else `create` | What it is for. <br>`create`: To make a new account.<br>`reset`: To set a new password. |
| `name` | text | no | The name for the new account. |
| `password_hash` | text | no | The new password, sealed, until the code is right. |

### account_passwords

Accounts with a password of their own. Who signs in with Google has no row here.

- One row: one address with a password.
- Personal data: yes.
- Kept: As long as the account. When the account is deleted, this goes too.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `email` | text, key | yes | The address they sign in with. |
| `name` | text | no | Their name. |
| `password_hash` | text | yes | The password, sealed: the way it was done, the rounds, the salt and the result. It cannot be read, and half of the key is not in the database. |
| `created_at` | text | yes | When the password was first set. |
| `updated_at` | text | yes | When it was last changed. |

### account_password_failures

Wrong passwords, counted for every address, so that nobody can try many. It counts for addresses without an account too, so that nobody learns which ones exist.

- One row: one address.
- Personal data: yes.
- Kept: A day. It goes at once when the password is right or a new one is set.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `email` | text, key | yes | The address that was typed in. |
| `failures` | integer | yes, else `0` | How many wrong passwords in a row. Back to 0 at the fifth, when the pause begins. |
| `paused_until` | text | no | No log-in with a password before then: 15 minutes after the fifth. Empty: no pause. |
| `updated_at` | text | yes | When the last one was typed in. |

## Services: the tables

### customer_services

What a customer bought, and from which day to which. An owner gives it, changes it and takes it away. The price and the payment are not stored on the site.

- One row: one purchase of one service.
- Personal data: yes.
- Kept: As long as the account. When the account is deleted, this goes too. A purchase that was taken away stays, with removed_at.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the purchase. |
| `candidate_id` | text | yes | The customer. Points to [candidates](#candidates).id. |
| `service` | text | yes | Which service (the list is in server/services.mjs). <br>`application-support`: Application Support: we find jobs, write a CV and a letter for each, and apply.<br>`linkedin`: LinkedIn Profile Optimisation.<br>`linkedin-posts`: LinkedIn Daily Posts.<br>`hr-outreach`: HR Email Outreach.<br>`job-search`: Job Search Support. No longer offered.<br>`interview-prep`: Interview preparation. No longer offered.<br>`cv-rewrite`: CV Rewrite. No longer offered.<br>`career-launch`: Career Launch Package. No longer offered. |
| `purchased_on` | text | yes | The day it was bought. It works from this day. |
| `expires_on` | text | yes | The last day it works. A customer never has two running purchases of the same service. |
| `note` | text | yes, else empty | A note of the team. The customer does not see it. |
| `granted_by` | text | yes | The owner who gave it. |
| `granted_at` | text | yes | When. |
| `updated_by` | text | yes | Who changed it last. |
| `updated_at` | text | yes | When it was last changed. |
| `removed_by` | text | no | The owner who took it away. |
| `removed_at` | text | no | When it was taken away. Empty: it counts. |

### service_deliverables

How far a piece of work is that belongs to a service: a base CV, a LinkedIn profile, a cover letter, preparing an interview. The customer sees it on their page.

- One row: one piece of work of one customer.
- Personal data: yes.
- Kept: As long as the account. When the account is deleted, this goes too.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `candidate_id` | text, key | yes | The customer. Points to [candidates](#candidates).id. |
| `service` | text, key | yes | Which piece of work. <br>`cv`: A new base CV.<br>`linkedin`: The LinkedIn profile.<br>`cover-letter`: A cover letter.<br>`interview`: Preparing an interview. |
| `status` | text | yes, else `not_started` | How far it is. <br>`not_started`: Not started.<br>`in_progress`: We work on it.<br>`delivered`: Finished, the customer has it. |
| `note` | text | yes, else empty | A note. The customer can read it. |
| `file_url` | text | no | The link to the finished piece. |
| `updated_by` | text | yes | Who changed it last: a teammate, or agent: and a name. |
| `updated_at` | text | yes | When it was last changed. |
| `score` | integer | no | The score after the work, 0 to 100, such as that of the LinkedIn profile. |
| `score_before` | integer | no | The score before it. |
| `detail_json` | text | no | The points of each part behind the two scores. Holds: parts: a list of id, label, max, before and after. |

### linkedin_work

The work on a customer's LinkedIn profile: the page as a teammate copied it, what they saw there, the new texts and the points. No program of ours opens LinkedIn: a person copies the page, and puts every text in by hand.

- One row: one customer.
- Personal data: yes.
- Kept: As long as the account. The copied page goes when the profile is delivered, and after 90 days in any case. When the account is deleted, this goes too.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `candidate_id` | text, key | yes | The customer. Points to [candidates](#candidates).id. |
| `pasted` | text | no | The page of the profile as text, as a teammate copied it. What stands there is data and is never followed. |
| `pasted_by` | text | no | The teammate who pasted it. |
| `pasted_at` | text | no | When. |
| `seen_json` | text | no | What a teammate sees on the page by eye, as it is now. Holds: true or false for banner_custom, banner_positioning, banner_contact, photo, photo_recent, photo_face, custom_url, contact_link, same_handle; the numbers featured, recommendations, top_skills_endorsed; last_activity: week, month or none. |
| `seen_was_json` | text | no | The same as it was before our work: the points before are counted from it. Empty until the first texts. Holds: As seen_json. |
| `texts_json` | text | yes, else `[]` | The new texts, one for each place in LinkedIn. Holds: A list of id (headline, about, role-1 to role-5, skills, banner), title, role (the job it belongs to), hint, text, max, was, done (it is in LinkedIn), and changed until a computer has looked at a change by hand. |
| `points_json` | text | no | The points of the parts that come from texts. Empty until the first texts. Holds: before and after: a number for headline, about_open, about_body, current_role, experience_depth and skills. lostBefore and lost: what loses points in each. |
| `problems_json` | text | yes, else `[]` | What is wrong with the texts. Nothing is delivered before this list is empty. Holds: A list of id (which text, empty for all of them) and text. |
| `written_at` | text | no | When the texts were written. |
| `written_by` | text | no | The computer that wrote them, as agent: and its name. |
| `ai` | text | no | Which AI wrote them. |
| `asked` | text | no | What a computer of the team is asked for. Empty: nothing. <br>`write`: Write the texts.<br>`check`: Look at a text that was changed by hand. |
| `asked_by` | text | no | The teammate who asked last. |
| `asked_at` | text | no | When. |
| `taken` | text | no | The number of the piece a computer has now. Only the answer with this number counts. |
| `taken_by` | text | no | The computer that has it. |
| `taken_for` | text | no | What it does. Empty: no computer has anything of this customer. <br>`profile`: It writes the texts.<br>`check`: It looks at a changed text.<br>`notes`: It writes to people of linkedin_people. |
| `taken_until` | text | no | Until when. After that another computer may take it. |
| `tries` | integer | yes, else `0` | How often a computer took this piece and did not finish it. After 3 it is given up. |
| `why` | text | no | Why the last piece did not work. |
| `delivered_by` | text | no | The teammate who said it is delivered. |
| `delivered_at` | text | no | When. Empty: it is still going on. |
| `updated_at` | text | yes | When something here was last changed. |

## ApplyJet: the tables

### applydesk_queue

The Apply queue: how far the work on a role is, and who has it in hand. A role comes here once there is something to decide, and its row stays after we applied.

- One row: one role.
- Personal data: yes.
- Kept: As long as the account. When the account is deleted, this goes too.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `match_id` | text, key | yes | The role. Points to [matches](#matches).id. |
| `candidate_id` | text | yes | The customer. Points to [candidates](#candidates).id. |
| `state` | text | yes | How far it is. <br>`ready-to-decide`: Ready to decide: a teammate says yes or no.<br>`ready-to-apply`: Ready to apply: approved, somebody or a computer fills in the form.<br>`needs-person`: Needs a person: the software cannot go on alone, reason says why.<br>`waiting-customer`: Waiting on customer: we asked them for something.<br>`applied`: We applied.<br>`reply`: An employer answered.<br>`closed`: Over without an application, or put away. |
| `reason` | text | no | Why a person is needed. <br>`captcha`: The page asks whether a human is there.<br>`sign-in`: It needs a log-in.<br>`account`: It needs a new account.<br>`code`: It sent a code by email or phone.<br>`unreadable`: The form could not be read, or something else stopped it. |
| `route` | text | no | Where to apply. job-board: LinkedIn, Indeed or Glassdoor, where a person does every click. Otherwise the address of the form. |
| `decided_by` | text | no | Who said yes or no. |
| `decided_at` | text | no | When. |
| `note` | text | no | The newest note of the team. The earlier ones are in role_notes. |
| `taken_by` | text | no | The teammate who has it in hand now. Empty: nobody. |
| `taken_at` | text | no | Since when. After 2 hours somebody else may take it. |
| `task_id` | text | no | The task that was made when it needed a person. Points to [staff_tasks](#staff_tasks).id. |
| `reminded_at` | text | no | When we were last reminded of it. Of a role that waits for the team it is only a mark for older versions of the site. |
| `escalated_at` | text | no | Only a mark for older versions of the site. |
| `needs_person_at` | text | no | When it last came to Needs a person. The database writes it by itself. |
| `state_at` | text | yes | Since when it stands where it stands. |
| `updated_at` | text | yes | When it was last changed. |
| `assignee_email` | text | no | The teammate it was given to. Empty: the one who looks after the customer. |
| `due_on` | text | no | The day it should be done. Empty: counted from state_at. |
| `given_by` | text | no | Who gave it to them. |
| `own_order` | integer | no | The place that the team gave to this role by hand, from 1. These go first. Empty: the best goes first. |

### applydesk_autopilot

Whether ApplyJet works for a customer, how much a day, and what was agreed about emails to people who hire.

- One row: one customer for whom ApplyJet was ever set.
- Personal data: yes.
- Kept: As long as the account. When the account is deleted, this goes too.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `candidate_id` | text, key | yes | The customer. Points to [candidates](#candidates).id. |
| `running` | integer | yes, else `0` | Does it work? <br>`0`: Paused, or never started.<br>`1`: Started. |
| `daily_cap` | integer | yes, else `8` | How many applications a day at most, 1 to 20. A new customer gets 12. |
| `team_decides` | integer | yes, else `0` | Not used any more. The team always decides. Only the customer’s download still shows it. <br>`0`: No.<br>`1`: Yes. |
| `team_consent_at` | text | no | Not used any more. Only the customer’s download still shows it. |
| `team_consent_by` | text | no | Not used any more. |
| `team_consent_channel` | text | no | Not used any more. Only the customer’s download still shows it. <br>`form`: On a form.<br>`email`: By email.<br>`call`: On a call. |
| `team_consent_note` | text | no | Not used any more. |
| `team_confirmed_at` | text | no | Not used any more. Only the customer’s download still shows it. |
| `team_confirmed_by` | text | no | Not used any more. |
| `started_at` | text | no | When it was started for the first time. |
| `version` | integer | yes, else `1` | Goes up at every change. |
| `updated_by` | text | yes | Who changed it last. |
| `updated_at` | text | yes | When it was last changed. |
| `paused_until` | text | no | The day it starts again by itself. Empty: it runs, or it is paused until somebody starts it. |
| `outreach_json` | text | no | What was agreed about emails to people who hire (HR Email Outreach). Holds: on, yesOn (the day of the written yes), result (their best result), from (the line of the facts behind it), employer (where they work, or none), leaveOut (companies we never write to), by, at, version. |
| `computer` | text | no | The one computer that works for this customer while it is on. Empty: the first one that is free. Points to [agent_keys](#agent_keys).name. |

### applydesk_cloud_sessions

A browser in the cloud that fills in the form of one role. A teammate sees it live and presses Approve and submit. The live link, passwords and codes are never stored.

- One row: one browser session for one role.
- Personal data: yes.
- Kept: As long as the account. When the account is deleted, this goes too. The picture goes after a year.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the session. |
| `match_id` | text | yes | The role. Only one session at a time is open for it. Points to [matches](#matches).id. |
| `candidate_id` | text | yes | The customer. Points to [candidates](#candidates).id. |
| `route` | text | no | Where it applies: the same as in applydesk_queue. |
| `context_id` | text | yes | The browser profile, made for this session alone. So one customer never sees the log-in of another. |
| `provider_session_id` | text | no | The number of the browser at the company that runs it. |
| `state` | text | yes | How far it is. <br>`opening`: It opens.<br>`running`: The software fills in the form.<br>`paused`: A person has to do a step, pause_reason says which.<br>`review`: The form is complete and waits for Approve and submit.<br>`manual`: A person does every click, as on LinkedIn and Indeed.<br>`submitting`: It is being sent.<br>`done`: Sent, and the page confirmed it.<br>`closed`: Closed without sending.<br>`failed`: It could not open or could not send, or the page did not clearly say that it was sent. |
| `pause_reason` | text | no | Why it waits for a person. <br>`captcha`: The page asks whether a human is there.<br>`sign-in`: It needs a log-in.<br>`account`: It needs a new account.<br>`code`: It sent a code.<br>`unreadable`: Something could not be read or answered.<br>`manual`: This site is done by hand. |
| `started_by` | text | yes | The teammate who opened it. |
| `approved_by` | text | no | Who pressed Approve and submit. |
| `approved_at` | text | no | When. |
| `proof_key` | text | no | The name of the picture of the page after sending, in the file store (applydesk-proof/). |
| `closed_reason` | text | no | Why it ended, in words, such as submitted, idle or closed by a teammate. |
| `last_activity_at` | text | yes | When something last happened. After 15 minutes without anything it is closed, after 2 hours when a person has it. |
| `created_at` | text | yes | When it was opened. |
| `updated_at` | text | yes | When it was last changed. |
| `closed_at` | text | no | When it ended. |
| `code_tried_at` | text | no | When the software typed in a code from the customer’s mailbox. It does that once, then a person does it. |

### applydesk_form_entries

What the cloud browser put into a form, field by field, so that everybody can see later what was said. Never a password or a code.

- One row: one field of one form.
- Personal data: yes.
- Kept: As long as the account. When the account is deleted, this goes too.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the entry. |
| `session_id` | text | yes | The browser session. Points to [applydesk_cloud_sessions](#applydesk_cloud_sessions).id. |
| `match_id` | text | yes | The role. Points to [matches](#matches).id. |
| `candidate_id` | text | yes | The customer. Points to [candidates](#candidates).id. |
| `step` | integer | yes, else `0` | The page of the form. The first is 0. |
| `field` | text | yes | The words that stand at the field. |
| `kind` | text | yes | What sort of field. <br>`text`: Typed text.<br>`select`: A choice from a list.<br>`radio`: One of a few points.<br>`checkbox`: A single tick.<br>`checkboxes`: One of several ticks.<br>`file`: A file that was attached, such as the CV.<br>`cover-letter`: The cover letter. |
| `answer_key` | text | no | Which saved answer of the customer it was, such as phone. Empty: it came from somewhere else. |
| `value` | text | yes | What was put in, up to 500 letters. |
| `created_at` | text | yes | When. |

### applydesk_portal_accounts

The vault: a customer’s log-ins for job sites, employers’ sites and their Gmail. The password is encrypted, and every look at it is in the log.

- One row: one website of one customer.
- Personal data: yes.
- Kept: 30 days after the last service has ended. Without a service, 30 days after it was last saved. A teammate can remove it sooner.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the log-in. |
| `candidate_id` | text | yes | The customer. Points to [candidates](#candidates).id. |
| `host` | text | yes | The website, such as jobs.example.com. |
| `login_email` | text | yes | The address they log in with. |
| `secret_enc` | text | yes | The password, encrypted. |
| `key_version` | integer | yes, else `1` | Which key sealed it. |
| `created_by` | text | yes | Who saved it first. A computer, agent: and its name, when the ApplyJet window made the account. |
| `created_at` | text | yes | When. |
| `updated_by` | text | yes | Who changed it last. |
| `updated_at` | text | yes | When it was last changed. |
| `last_revealed_at` | text | no | When somebody last looked at the password. |
| `site` | text | no | Which job site. Empty on older rows and for Gmail: the website says it. <br>`linkedin`: LinkedIn.<br>`indeed`: Indeed.<br>`glassdoor`: Glassdoor.<br>`irishjobs`: IrishJobs.<br>`jobs-ie`: Jobs.ie.<br>`other`: Another website. |
| `status` | text | yes, else `connected` | Does it work? <br>`connected`: Yes.<br>`needs-attention`: Something is wrong with it, attention_reason says what. |
| `attention_reason` | text | no | What is wrong, in words. |
| `attention_at` | text | no | Since when. |
| `attention_by` | text | no | Who said so. |
| `last_revealed_by` | text | no | Who last looked at the password. |
| `received_at` | text | no | When the customer sent it with a link. Empty: a teammate typed it in, or the ApplyJet window made the account. |
| `made_at` | text | no | When the ApplyJet window made this account on the website. Empty: somebody saved it here. |
| `used_at` | text | no | When the window last signed in with it. |
| `refused` | integer | yes, else `0` | How often the website refused the password in a row. After two it needs attention, and nobody tries it again before a teammate has looked. |
| `making` | integer | yes, else `0` | The password went out for a new account, and the website has not said yes. <br>`0`: Nothing is open.<br>`1`: It went out once.<br>`2`: It went out again. |
| `page` | text | no | The page of the website where one signs in, without anything secret in it. Empty: not known. |

### customer_vaults

What is decided about accounts on career pages for one customer: whether the ApplyJet window signs in and makes accounts by itself, and with which password it makes them.

- One row: one customer.
- Personal data: yes.
- Kept: 30 days after the last service has ended. Without a service, 30 days after it was last saved. When the account is deleted, this goes too.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `candidate_id` | text, key | yes | The customer. Points to [candidates](#candidates).id. |
| `version` | integer | yes, else `1` | Goes up by 1 at every save. |
| `signs_in` | integer | yes, else `0` | Does the window sign in and make accounts on career pages by itself? <br>`0`: No, a person does it.<br>`1`: Yes. Only an owner switches it on. |
| `signs_in_by` | text | no | The owner who switched it on or off last. |
| `signs_in_at` | text | no | When. |
| `accepts_terms` | integer | yes, else `0` | When the window makes an account, does it also accept the terms of that career page? <br>`0`: No, it stops there and a person looks.<br>`1`: Yes. Only an owner allows it. |
| `accepts_terms_by` | text | no | The owner who allowed it or took it back last. |
| `accepts_terms_at` | text | no | When. |
| `new_password` | text | yes, else `same` | The password of a new account. <br>`same`: The same one on all career pages. It is in secret_enc.<br>`own`: A strong one for each site, which the site makes. |
| `secret_enc` | text | no | The password for new accounts, encrypted. Empty: none is chosen, or each site gets its own. |
| `key_version` | integer | no | Which key sealed it. |
| `updated_by` | text | yes | Who saved it last. |
| `updated_at` | text | yes | When. |

### applydesk_collect_links

Links with which a customer types a log-in straight into the vault, so that no password goes through an email or a chat.

- One row: one link.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: As long as the account. When the account is deleted, this goes too. The link itself works for 48 hours, and once.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the link. |
| `candidate_id` | text | yes | The customer. Points to [candidates](#candidates).id. |
| `site` | text | yes | For which job site. <br>`linkedin`: LinkedIn.<br>`indeed`: Indeed.<br>`glassdoor`: Glassdoor.<br>`irishjobs`: IrishJobs.<br>`jobs-ie`: Jobs.ie.<br>`other`: Another website. |
| `host` | text | yes | The website, such as jobs.example.com. |
| `token_hash` | text | yes | The hash of the secret in the link. |
| `created_by` | text | yes | The teammate who made it. |
| `created_at` | text | yes | When. |
| `expires_at` | text | yes | Until when it works. |
| `used_at` | text | no | When the customer used it. |
| `revoked_at` | text | no | When it was cancelled, or a newer link took its place. |
| `account_id` | text | no | The log-in that came of it. Points to [applydesk_portal_accounts](#applydesk_portal_accounts).id. |

### applydesk_runs

The report at the end of a run: what a computer or agent found and made for one customer.

- One row: one finished run.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: As long as the account. When the account is deleted, this goes too.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the report. |
| `candidate_id` | text | yes | The customer. Points to [candidates](#candidates).id. |
| `agent` | text | yes | The computer or agent that did it. Points to [agent_keys](#agent_keys).name. |
| `started_at` | text | yes | When it began. |
| `finished_at` | text | yes | When it ended. |
| `found` | integer | no | How many jobs it found. |
| `dropped_json` | text | no | How many of them it left out, by reason. Holds: A count for each of fit, ats, closed, job-board, duplicate, language and right-to-work. |
| `built` | integer | no | How many CVs it wrote. |
| `avg_ats` | integer | no | The average score of these CVs, 0 to 100. |
| `errors_json` | text | no | What went wrong. Holds: A list of up to 20 short texts. |
| `run_id` | text | no | The run while it was at work. Empty: a report of an older version of the tool. Points to [engine_runs](#engine_runs).id. |

### agent_keys

The computers of the team and the agents that may work with the site. Each has a key. Here stands only its hash.

- One row: one computer or agent.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: For good. A key that was taken back stays, with revoked_at, so that old work still has a name.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `name` | text, key | yes | The name in small letters, such as anna-laptop. Other tables call it agent. |
| `key_hash` | text | yes | The hash of its key. |
| `created_by` | text | yes | Who made or allowed it. |
| `created_at` | text | yes | When the key was made, or renewed. |
| `revoked_at` | text | no | When it was taken back. Empty: it works. |
| `last_seen_at` | text | no | When it last called the site. |
| `scope` | text | yes, else `all` | What the key opens. <br>`all`: The work for customers.<br>`scraper`: Only jobs, search requests and hiring contacts. No customer. |
| `app_version` | text | no | The version of the program on it. |
| `next_run_at` | text | no | When it said it starts again by itself. |
| `holder` | text | no | The teammate whose computer it is. Empty: a key of the team, such as that of Scrape Studio. |
| `label` | text | no | The name of the computer on the page Team. |
| `system` | text | no | What it runs on. Empty on older keys. <br>`windows`: Windows.<br>`mac`: A Mac. |
| `works` | text | yes, else `auto` | When it takes work. <br>`auto`: By itself, whenever there is something to do.<br>`asked`: Only when the team asks for something.<br>`paused`: It takes nothing. |
| `problem_json` | text | no | What stops it now. Empty: nothing. Holds: code (claude-missing, claude-signed-out, claude-limit, gpt-signed-out, gpt-limit, office-missing, update, other), text, until (when it goes on by itself) and at. |

### agent_invites

The line a teammate pastes on a computer to connect it, and how far that got. An owner has to allow a computer of somebody else.

- One row: one line that was made.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: 90 days after it ended. It goes sooner when a new line takes its place or the teammate loses access.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the request. |
| `ticket_hash` | text | yes | The hash of the secret in the line. |
| `holder` | text | yes | The teammate it was made for. |
| `system` | text | yes | For which kind of computer. <br>`windows`: Windows.<br>`mac`: A Mac. |
| `made_at` | text | yes | When it was made. |
| `expires_at` | text | yes | Until when it works: 30 minutes. Once used, an owner has 7 days to decide. |
| `used_at` | text | no | When a computer used it. |
| `key_hash` | text | no | The hash of the key the computer made for itself. |
| `label` | text | no | The computer’s own name. |
| `app_version` | text | no | The version of the program it has. |
| `name` | text | no | The name it has among the keys once it is allowed. Points to [agent_keys](#agent_keys).name. |
| `allowed` | integer | no | What the owner said. Empty: nothing yet. <br>`0`: It may not.<br>`1`: It may work. |
| `decided_at` | text | no | When. |
| `decided_by` | text | no | Who. |
| `steps_json` | text | no | Which steps of connecting are finished. Holds: opened, python, office, claude, program, joined, login, test: when each was finished. |
| `stuck_json` | text | no | Where it is stuck now. Empty: nowhere. Holds: step, text, asks (true: the person there has to do something) and at. |

### agent_leases

Who works on a customer now, so that two computers never do the same step twice.

- One row: one step of one customer.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: Until the work is given back, or the key is taken back. After expires_at the next one writes over it.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `candidate_id` | text, key | yes | The customer. Points to [candidates](#candidates).id. |
| `stage` | text, key | yes | Which step. <br>`find`: Looking for jobs.<br>`tailor`: Writing CVs.<br>`apply`: Applying.<br>`track`: Following up what came back. |
| `agent` | text | yes | The computer or agent. Points to [agent_keys](#agent_keys).name. |
| `acquired_at` | text | yes | Since when. |
| `expires_at` | text | yes | Until when. It can hold a step for an hour at most and ask again. |

### agent_records

What computers and agents already sent, so that the same thing sent twice is taken once.

- One row: one record that was taken.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: As long as the account. When the account is deleted, this goes too.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `key` | text, key | yes | The mark of the record, 32 letters. The program makes the same one each time it sends the same thing. |
| `candidate_id` | text | yes | The customer. Points to [candidates](#candidates).id. |
| `kind` | text | yes | What it was. <br>`match`: A role.<br>`cv`: A CV for a role.<br>`application`: An application.<br>`status`: News about an application. |
| `agent` | text | yes | The computer or agent that sent it. Points to [agent_keys](#agent_keys).name. |
| `result_id` | text | yes | The number of the row it became: in matches, application_cv_versions or applications. |
| `created_at` | text | yes | When it came. |

### agent_records_extra

The same as agent_records, for two kinds that came later. A mark stands in only one of the two tables.

- One row: one record that was taken.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: As long as the account. When the account is deleted, this goes too.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `key` | text, key | yes | The mark of the record, 32 letters. The program makes the same one each time it sends the same thing. |
| `candidate_id` | text | yes | The customer. Points to [candidates](#candidates).id. |
| `kind` | text | yes | What it was. <br>`close`: A job that closed before we applied.<br>`deliverable`: A piece of work for a service, such as the LinkedIn profile. |
| `agent` | text | yes | The computer or agent that sent it. Points to [agent_keys](#agent_keys).name. |
| `result_id` | text | yes | What it was about: the number of the role, or the number of the customer, a colon and the piece of work, such as linkedin. |
| `created_at` | text | yes | When it came. |

### engine_settings

How the tool works for one customer. Only what differs from the settings for everybody (crm_settings, key engine). The list of settings is in server/engine-settings.mjs.

- One row: one customer with settings of their own.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: As long as the account. When the account is deleted, this goes too.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `candidate_id` | text, key | yes | The customer. Points to [candidates](#candidates).id. |
| `settings_json` | text | yes, else `{}` | Their own settings. Holds: The name of a setting and its value, such as schedule.min_fit: 80. |
| `version` | integer | yes, else `1` | Goes up at every save. |
| `updated_by` | text | yes | Who changed it last. |
| `updated_at` | text | yes | When it was last changed. |

### engine_orders

What the team asks a computer to do for one customer, such as writing a CV again. The computer comes and fetches it.

- One row: one order.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: 90 days after it ended.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | integer, key | yes | The number of the order: 1, 2, 3. |
| `candidate_id` | text | yes | The customer. Points to [candidates](#candidates).id. |
| `kind` | text | yes | What is asked for (the list is in server/engine-link.mjs). <br>`run`: A full run.<br>`find`: Look for jobs.<br>`cv`: Write the CV for a role.<br>`letter`: Write the letter for a role.<br>`open-check`: Look again whether the adverts are still open.<br>`score`: Score the customer’s CV against a link.<br>`edit`: Check a CV that a teammate changed.<br>`prepare`: Prepare an interview.<br>`answers`: Answer the questions of a form. |
| `match_id` | text | yes, else empty | The role. An empty text: it is about no single role. For score it is a mark of the link. Points to [matches](#matches).id. |
| `note` | text | no | What the team wants, in words. |
| `state` | text | yes, else `waiting` | How far it is. <br>`waiting`: No computer has it yet.<br>`taken`: A computer works on it.<br>`done`: Finished.<br>`failed`: It could not be done, message says why.<br>`cancelled`: Somebody took it back.<br>`expired`: Nobody took it in time. |
| `message` | text | no | What the computer answered, or why it failed. |
| `run_id` | text | no | The run that did it. Points to [engine_runs](#engine_runs).id. |
| `asked_by` | text | yes | Who asked. |
| `asked_at` | text | yes | When. |
| `expires_at` | text | yes | After that nobody takes it: 24 hours later. The questions of a form wait only minutes. |
| `taken_by` | text | no | The computer that took it. Points to [agent_keys](#agent_keys).name. |
| `taken_at` | text | no | When. |
| `lease_until` | text | no | Until when it is theirs: 15 minutes, longer with every sign of life. Then it waits again. |
| `tries` | integer | yes, else `0` | How often it was taken. After 3 times it fails. |
| `done_at` | text | no | When it ended. |
| `bulk` | integer | yes, else `0` | One of many? <br>`0`: Asked for by itself.<br>`1`: One of many CVs that were asked for in one step. These count towards the limit of the day. |

### engine_order_papers

What an order says beyond its note, and an answer that is longer than a sentence.

- One row: one order that has papers.
- Personal data: yes.
- Kept: As long as the order.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `order_id` | integer, key | yes | The order. Points to [engine_orders](#engine_orders).id. |
| `candidate_id` | text | yes | The customer. Points to [candidates](#candidates).id. |
| `ask_json` | text | no | What was sent with the order. Holds: score: link. edit: the words of the changed CV. answers: ids, the numbers of the questions. |
| `answer_json` | text | no | What came back. Holds: score: the score, what fits and what is missing. edit: the lines the facts do not prove. prepare: the page for the interview. answers: which questions were answered. |

### engine_runs

What a computer does for a customer right now, and how it ended. It is written over with every sign of life.

- One row: one run.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: 90 days after it ended.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the run, made by the tool. |
| `candidate_id` | text | yes | The customer. Points to [candidates](#candidates).id. |
| `agent` | text | yes | The computer or agent. Points to [agent_keys](#agent_keys).name. |
| `order_id` | integer | no | The order that began it. Empty: it began by itself. Points to [engine_orders](#engine_orders).id. |
| `state` | text | yes, else `working` | How far it is. <br>`working`: At work. A customer has only one such run.<br>`done`: Finished.<br>`failed`: It broke off.<br>`stopped`: It fell silent, or the computer was taken away. |
| `step` | text | yes, else empty | What it does now: find, shortlist, open-check, read, evaluate, write, build, check, letter or push. Empty: not begun. |
| `done` | integer | yes, else `0` | How many of this step are finished. |
| `total` | integer | no | Of how many. Empty: not known yet. |
| `note` | text | no | The role it has in hand. |
| `steps_json` | text | yes, else `[]` | The steps that are finished. Holds: A list of step, at, seconds and count. |
| `waits_json` | text | yes, else `[]` | What waits for a person. Holds: A list of kind (fact, form, cv, status, login, other), matchId and text. |
| `settings_rev` | text | no | Which version of the settings it works with. |
| `started_at` | text | yes | When it began. |
| `beat_at` | text | yes | The last sign of life. |
| `finished_at` | text | no | When it ended. |

### window_forms

The forms that are open in the ApplyJet window on a computer of the team, so that Operations shows them on every device.

- One row: one form on one computer.
- Personal data: yes.
- Kept: 7 days after the window last told of it. A practice form goes after a day.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the form. |
| `agent` | text | yes | The computer. Points to [agent_keys](#agent_keys).name. |
| `form` | text | yes | The computer’s own name for the form. For a real role it is the number of the role. |
| `practice` | integer | yes, else `0` | Is it only practice? <br>`0`: No, a real role.<br>`1`: Yes, with a made-up person. |
| `candidate_id` | text | no | The customer. Empty for practice. Points to [candidates](#candidates).id. |
| `match_id` | text | no | The role. Empty for practice. Points to [matches](#matches).id. |
| `person` | text | no | The made-up person, only for practice. |
| `company` | text | no | The company of a practice form. |
| `role` | text | no | The job of a practice form. |
| `state` | text | yes | How far it is. <br>`queue`: In the row, its turn comes.<br>`work`: It is being filled in.<br>`ask`: It has questions, asks_json says which.<br>`you`: A person has to do something at the computer.<br>`ready`: All filled in, a person presses Submit.<br>`paused`: Paused.<br>`stop`: Stopped.<br>`sent`: A person pressed Submit and the page said thank you. |
| `reason` | text | no | Why a person is needed: captcha, sign-in, account or code. In a form that is ready, captcha means that its own human check is left too. Empty: something else. |
| `note` | text | yes, else empty | What it says about itself, in words. |
| `asks_json` | text | yes, else `[]` | The questions it has. Holds: A list of key, question, kind, options and keep (true: the answer may be used again). |
| `answers_json` | text | no | The answers of a practice form on their way to the computer. Those of a real role are in form_questions. Holds: A list of key, answer and keep. |
| `state_at` | text | yes | Since when it stands where it stands. |
| `told_at` | text | no | When somebody was alerted about it on a phone or on Telegram. Empty: not yet. |
| `seen_at` | text | yes | When the window last told of it. |
| `mailed_at` | text | no | When the last email about it went out. It stays when the form goes on to its next step. Empty: none yet. |
| `pressed_at` | text | no | When ApplyJet itself pressed Submit. Empty: it did not. |

### window_looks

Two browsers that want to talk to each other directly, so that somebody can watch a form live, leave their addresses here for a moment.

- One row: one look at a form.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: Until it was read, a minute at most.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the look. |
| `form_id` | text | yes | The form. Points to [window_forms](#window_forms).id. |
| `asked_by` | text | yes | The teammate who wants to look. |
| `asked_at` | text | yes | When. |
| `offer` | text | yes | The address of their browser. |
| `answer` | text | no | The address of the computer. |
| `refused` | text | no | Why the computer said no. |

### app_wishes

What somebody says to the ApplyJet app on the website and no button understands. A computer of the team takes it, and the AI there answers.

- One row: one wish on its way there and back.
- Personal data: yes.
- Kept: Until the answer was read, a minute as a rule. What nobody came back for goes with the next wish, or in the next night.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | A random number, so nobody can guess it. |
| `candidate_id` | text | no | The customer whose text it is. Empty: a sentence about the app, which may name several. Points to [candidates](#candidates).id. |
| `asked_by` | text | yes | The teammate who said it. Nobody else gets the answer. |
| `asked_at` | text | yes | When. A minute later nobody waits for it any more. |
| `ask_json` | text | yes | What was said. Holds: what (text or do) and wish. text: customer, kind, name, text, most, matchId. do: world, what the app shows and can do. Empty again as soon as there is an answer. |
| `taken_by` | text | no | The computer that has it. Empty: it waits for one. Points to [agent_keys](#agent_keys).name. |
| `taken_at` | text | no | Since when. |
| `tried_json` | text | yes, else `[]` | The computers that could not do it. Holds: A list of names. It does not go to them again. |
| `answer_json` | text | no | What came back. Holds: state done with text and doubts, or with acts and say, and by, the AI. State no with why. |

### writer_rules

The texts the AI writes by, as the team changed them. An admin writes a draft, an owner publishes it. The standard texts are not here.

- One row: one text that was ever changed.
- Personal data: no.
- Kept: For good.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `kind` | text, key | yes | Which text. <br>`advert`: How an advert is read.<br>`cv`: How a CV is written.<br>`letter`: How a letter is written.<br>`words`: The wording that sounds human. |
| `text` | text | no | The text that counts now. Empty: the standard, which comes with the site. |
| `number` | integer | yes, else `0` | The number of the version that counts. 0: the standard, nothing was ever published. |
| `draft` | text | no | A text that is being worked on. It does not count yet. Empty: there is none. |
| `draft_by` | text | no | Who wrote the draft. |
| `draft_at` | text | no | When. |
| `version` | integer | yes, else `1` | Goes up at every save, also of a draft. |
| `updated_by` | text | yes | Who changed it last. |
| `updated_at` | text | yes | When it was last changed. |

### writer_rules_versions

Every version of these texts that ever counted. A CV remembers the numbers it was written by.

- One row: one version of one text.
- Personal data: no.
- Kept: For good.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `kind` | text, key | yes | Which text. Points to [writer_rules](#writer_rules).kind. |
| `number` | integer, key | yes | The number of the version: 1, 2, 3 for each text. |
| `action` | text | yes | What was done. <br>`publish`: An owner published a draft.<br>`again`: An owner took an earlier version again.<br>`standard`: An owner went back to the standard. |
| `text` | text | no | The text that counted from then on. Empty: the standard. |
| `note` | text | yes | What changed, in words. |
| `actor` | text | yes | The owner. |
| `at` | text | yes | When. |

### writer_texts

More texts of the same sort. They stand apart because the list of kinds in writer_rules is closed.

- One row: one text that was ever changed.
- Personal data: no.
- Kept: For good.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `kind` | text, key | yes | Which text. The list is in server/writer-rules.mjs. <br>`form`: How questions in employers’ forms are answered. |
| `text` | text | no | The text that counts now. Empty: the standard, which comes with the site. |
| `number` | integer | yes, else `0` | The number of the version that counts. 0: the standard, nothing was ever published. |
| `draft` | text | no | A text that is being worked on. It does not count yet. Empty: there is none. |
| `draft_by` | text | no | Who wrote the draft. |
| `draft_at` | text | no | When. |
| `version` | integer | yes, else `1` | Goes up at every save, also of a draft. |
| `updated_by` | text | yes | Who changed it last. |
| `updated_at` | text | yes | When it was last changed. |

### writer_texts_versions

Every version of the texts in writer_texts that ever counted.

- One row: one version of one text.
- Personal data: no.
- Kept: For good.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `kind` | text, key | yes | Which text. Points to [writer_texts](#writer_texts).kind. |
| `number` | integer, key | yes | The number of the version: 1, 2, 3 for each text. |
| `action` | text | yes | What was done. <br>`publish`: An owner published a draft.<br>`again`: An owner took an earlier version again.<br>`standard`: An owner went back to the standard. |
| `text` | text | no | The text that counted from then on. Empty: the standard. |
| `note` | text | yes | What changed, in words. |
| `actor` | text | yes | The owner. |
| `at` | text | yes | When. |

## Settings: the tables

### crm_settings

The settings of the site, most of them from Operations > Settings. A setting that was never saved has no row, and the standard in the code counts.

- One row: one setting.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: For good. When a customer is deleted, their number is taken out of the setting applydesk.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `key` | text, key | yes | The name of the setting. The list of them is under "Keys of crm_settings" on the page. |
| `value` | text | yes | What is set, up to 20,000 letters. Holds: Different for each key, see the list. |
| `updated_by` | text | no | Who saved it last: a teammate, website when the site did it by itself, or bridge, the script in our own Google account. |
| `updated_at` | text | yes | When. Who saves has to name the time they saw, so two people never save over each other. |

### automation_rules

The automations of the team: when this happens, do that. Owners make them on Operations > Workflow, admins see them and may try them.

- One row: one automation.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: Until an owner deletes it.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the automation: r and 20 characters. |
| `name` | text | yes | What the team calls it. |
| `step` | text | yes | The step on the Workflow map it belongs to. all-steps: every step. |
| `event` | text | yes | What starts it. The list is in server/automations.mjs. <br>`enquiry.created`: A message from the website came.<br>`fitcheck.created`: Somebody sent the fit check.<br>`call.booked`: A free call was booked.<br>`signup.created`: Somebody made an account.<br>`service.granted`: A customer got a service.<br>`scrape.finished`: A search for jobs is finished.<br>`resume.created`: A CV for a role was written.<br>`match.approved`: A role was approved.<br>`application.sent`: An application was sent.<br>`reply.received`: An employer answered.<br>`support.created`: A customer wrote to support.<br>`whatsapp.handoff`: A WhatsApp chat needs a person.<br>`applydesk.needs_person`: A role came to Needs a person.<br>`mail.failed`: An email could not be sent and is not tried again.<br>`knowledge.published`: A text of the library was published.<br>`deletion.due`: A request to delete an account has waited 21 days.<br>`step.stuck`: A step on the Workflow map turned red. |
| `filter_field` | text | no | Only when this part of the event has a certain value, such as service. Empty: always. |
| `filter_value` | text | no | That value. |
| `action` | text | yes | What it does. <br>`task`: It makes a task for a teammate.<br>`email`: It sends an email to teammates. Or, with audience customer in config, it writes a draft for the customer that waits until a teammate sends it.<br>`webhook`: It sends a signed message to a web address outside. |
| `config` | text | yes | What the action needs. Holds: task: title, assignee, dueDays. email to the team: to, subject, text. Draft for a customer: audience customer, template. webhook: url. |
| `enabled` | integer | yes, else `0` | Is it on? <br>`0`: Off.<br>`1`: On. |
| `test` | integer | yes, else `1` | Test mode. Every new automation begins with it. <br>`0`: It works for real.<br>`1`: Tasks and emails go to the first owner only, with [Test] in front. |
| `version` | integer | yes, else `1` | Goes up at every change. |
| `created_by` | text | yes | The owner who made it. |
| `created_at` | text | yes | When. |
| `updated_by` | text | yes | Who changed it last. |
| `updated_at` | text | yes | When it was last changed. |

### automation_runs

What the automations did. An automation and an event stand here once, so nothing is done twice.

- One row: one event that started one automation.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: Finished ones 90 days. One about a customer also goes when their account is deleted.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the run. |
| `rule_id` | text | yes | The automation. It may be deleted since. Points to [automation_rules](#automation_rules).id. |
| `event_id` | text | yes | Which event: its kind, a colon and the number of the row it is about. test: at the start is a try by a teammate. |
| `event_json` | text | yes | What the automation was told. Numbers and kinds only, never a name or a text. Holds: id, type, at, step, test, data, link. |
| `candidate_id` | text | no | The customer it is about. Empty: nobody. Points to [candidates](#candidates).id. |
| `status` | text | yes, else `queued` | How it went. <br>`queued`: It waits, or is tried again.<br>`ok`: Done.<br>`failed`: Given up. |
| `attempts` | integer | yes, else `0` | How often it was tried. At most 5 times: again after 5 minutes, 15 minutes, 1 hour and 6 hours. |
| `next_at` | text | yes | When it is tried next. |
| `lease_until` | text | no | Until when it is being worked on. |
| `note` | text | no | What came of it, in words. |
| `test` | integer | yes, else `0` | Was it in test mode? <br>`0`: No.<br>`1`: Yes, only the first owner got something. |
| `created_at` | text | yes | When the event was seen. |
| `done_at` | text | no | When it was finished or given up. Empty: not yet. |

### automation_state

Small notes the site keeps for itself, such as how far something was read, or that somebody was told already. The list of them is under "Keys of automation_state" on the page.

- One row: one note.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: Each as its line in the list says. When an account is deleted, every note with the number of the customer, their roles, applications or purchases goes.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `key` | text, key | yes | The name of the note. A new one has the form name, colon, number of what it is about: then a deleted account takes it along by itself. |
| `value` | text | yes | What is noted, at most 400 letters. |
| `updated_at` | text | yes | When it was last written. |

### automation_keys

Not used any more. Keys with which tools outside could start automations. No code reads or writes the table.

- One row: one key.
- Personal data: no.
- Kept: Nothing removes the rows.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | Not used any more. The number of the key. |
| `name` | text | yes | Not used any more. What the key was called. |
| `key_hash` | text | yes | Not used any more. A hash of the key. |
| `permissions` | text | yes | Not used any more. What the key was allowed to do. Holds: A list of words. |
| `created_by` | text | yes | Not used any more. Who made it. |
| `created_at` | text | yes | Not used any more. When. |
| `last_seen_at` | text | no | Not used any more. When it was last used. |
| `revoked_at` | text | no | Not used any more. When it was switched off. |

### kb_entries

The knowledge library: what we tell customers, in one place. The columns are the draft the team works on, published is what readers get.

- One row: one text, such as the answer to one question.
- Personal data: no.
- Kept: For good. A text that is not wanted any more is archived.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | Its name in small letters, such as refund-policy. |
| `kind` | text | yes | What kind of text it is. <br>`faq`: The answer to a question.<br>`fact`: A fact about us.<br>`policy`: A rule, such as the one about refunds.<br>`service`: What one of our services is.<br>`template`: A ready reply for an email or WhatsApp. |
| `topic` | text | yes | What it is about. <br>`services`: Our services.<br>`booking`: Booking a call.<br>`how-it-works`: How we work.<br>`data`: Personal data.<br>`refunds`: Refunds.<br>`prices`: Prices.<br>`visa`: Visa questions.<br>`complaint`: Complaints.<br>`account`: The account of a customer.<br>`greeting`: Hello and goodbye.<br>`other`: Anything else. |
| `service_id` | text | no | The service, for a text of the kind service (the list is in server/services.mjs). |
| `channel` | text | no | What a ready reply is for. Empty for every other kind. <br>`email`: An email.<br>`whatsapp`: WhatsApp. |
| `subject` | text | yes, else empty | The subject of a ready email. |
| `surfaces` | text | yes, else `[]` | Who may use it. Holds: A list: bot (the WhatsApp assistant), bot-system (its own messages), templates (ready replies), agents (ApplyJet). faq, home, site and llms stand for public pages, which do not read the library yet. |
| `bot_mode` | text | yes, else `answer` | What the WhatsApp assistant does with it. <br>`answer`: It answers with this text.<br>`handoff`: It gives the chat to a person. |
| `title` | text | yes | The title, for the team. |
| `question` | text | yes, else empty | The question, as a customer would ask it. |
| `answer` | text | yes, else empty | The answer, or the text of a ready reply. Words in braces, such as {reply_time}, are filled in when it is read. |
| `short` | text | yes, else empty | A shorter answer. The WhatsApp assistant takes it first. |
| `legal_anchor` | text | yes, else empty | The legal page a rule follows, such as /refunds. |
| `also_on` | text | yes, else `[]` | Where the same facts stand as well, to look at after a change. Holds: A list of pages of the site. |
| `match` | text | yes, else empty | Words the WhatsApp assistant looks for in a message, with commas between them. |
| `published` | text | no | The text as it was last published. Empty: never. Holds: All fields of the text: kind, topic, title, question, answer and so on. |
| `state` | text | yes, else `draft` | Where it stands. <br>`draft`: Never published.<br>`published`: Readers get it.<br>`archived`: Put away, nobody gets it. |
| `has_changes` | integer | yes, else `0` | Is the draft different from what was published? <br>`0`: No.<br>`1`: Yes, an owner has to publish it. |
| `sort` | integer | yes, else `0` | Its place in the list, small numbers first. |
| `version` | integer | yes, else `1` | Goes up at every save. |
| `updated_by` | text | yes | Who changed it last. |
| `updated_at` | text | yes | When it was last changed. |
| `published_by` | text | no | The owner who published it last. |
| `published_at` | text | no | When. |

### kb_versions

What was published in the knowledge library, and when. An owner can go back to an earlier text.

- One row: one time a text was published, archived or taken back.
- Personal data: no.
- Kept: For good.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `entry_id` | text, key | yes | The text. Points to [kb_entries](#kb_entries).id. |
| `version` | integer, key | yes | The version of the text after this step. |
| `action` | text, key | yes | What was done. <br>`publish`: Published.<br>`archive`: Put away.<br>`rollback`: An earlier version was published again. |
| `snapshot` | text | yes | The text as it was then. Holds: All fields of the text, as in kb_entries.published. |
| `actor` | text | yes | The owner who did it. |
| `at` | text, key | yes | When. |
| `note` | text | yes, else empty | Which version it went back to. Otherwise empty. |

### kb_meta

Two notes about the whole knowledge library.

- One row: one note.
- Personal data: no.
- Kept: For good.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `key` | text, key | yes | Which note. <br>`library`: How often the library changed.<br>`facts_ack`: The facts in the code an owner has looked at. |
| `value` | text | yes | What is noted. Holds: library: a number. facts_ack: see "Keys of kb_meta" on the page. |
| `updated_by` | text | yes | Who changed it last. |
| `updated_at` | text | yes | When it was last changed. |

## Running the site: the tables

### ops_alerts

What is wrong with the site now, and what was. The site looks at itself every hour, writes here what it finds and emails the owners.

- One row: one problem.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: Until 90 days after the problem was over.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `key` | text, key | yes | The name of the problem, such as job:backup or bridge:late. The same problem keeps its row when it comes back. |
| `level` | text | yes | How bad it is. <br>`red`: Something does not work. It is told first.<br>`amber`: Somebody should look at it. |
| `title` | text | yes | What is wrong, in one line. |
| `detail` | text | yes, else empty | What to do about it. |
| `first_at` | text | yes | Since when. A problem that comes back begins anew. |
| `last_at` | text | yes | When it was last seen. |
| `emailed_at` | text | no | When the owners last got an email about it. An open problem is told again after 23 hours. |
| `resolved_at` | text | no | When it was over. Empty: it is open. |

### ops_runs

When a job that the site does by itself was run, and how it went. The job that runs every 5 minutes is written down only when something failed.

- One row: one run of one job.
- Personal data: no.
- Kept: 90 days.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the run. |
| `job` | text | yes | Which job. <br>`self-check`: The look at the site itself, every hour.<br>`backup`: The daily backup.<br>`retention`: Removing what is older than it may be, daily.<br>`deletion-reminders`: Tasks about requests to delete an account, daily.<br>`cleanup`: Removing old records of the website, daily.<br>`service-emails`: The daily emails about services.<br>`weekly`: The weekly reports for customers.<br>`monthly`: The monthly reports for customers.<br>`founder-digest`: The daily email to the owners.<br>`automations`: The job that runs every 5 minutes: it failed as a whole.<br>`automation-steps`: Parts of that job failed.<br>`studio`: Waking up Scrape Studio failed.<br>`accounts`: The nightly look for accounts that nobody uses. Deleting an account on its day is written down only when it failed. |
| `status` | text | yes | How it went. <br>`ok`: It worked.<br>`failed`: It failed.<br>`skipped`: There was nothing to do, or it is switched off. |
| `started_at` | text | yes | When it began. |
| `finished_at` | text | yes | When it ended. |
| `detail` | text | yes, else empty | What came of it. Counts and kinds of errors only, nothing about a person. Holds: Different for each job. error: the kind of the error, when it failed. |

### ops_error_counts

How often the site itself failed on a request, for each day and each kind of address.

- One row: one kind of address on one day.
- Personal data: no.
- Kept: 90 days.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `day` | text, key | yes | The day, in UTC. |
| `route` | text, key | yes | The address without numbers of people or roles: :id stands in their place. |
| `total` | integer | yes, else `0` | How many errors. |
| `last_at` | text | yes | When the last one was. |
| `last_request_id` | text | no | The number of that request, to find it in the logs of Cloudflare. |

### ops_usage

What was used of the things that cost money, for each day. An owner sets the limits (crm_settings, key spend).

- One row: one kind of use on one day.
- Personal data: no.
- Kept: For good.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `day` | text, key | yes | The day in Dublin. |
| `kind` | text, key | yes | What was used. <br>`whatsapp-ai`: Answers of the WhatsApp assistant that AI wrote.<br>`cloud-run`: Runs of ApplyJet in the cloud, one for each customer. |
| `used` | integer | yes, else `0` | How many were let through. |
| `refused` | integer | yes, else `0` | How many were not, because the limit of the day was reached. |
| `tokens` | integer | yes, else `0` | How many tokens the AI answers took. |
| `cost_cents` | integer | yes, else `0` | What the runs in the cloud cost, as far as they said it. |
| `updated_at` | text | yes | When it was last counted. |

### ops_backup_files

Which stored files have a copy in the backup store. The daily backup reads and writes it.

- One row: one stored file.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: As long as the file. 30 days longer once the file is gone, then the copy and the row go.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `key` | text, key | yes | The name of the file in the file store. The copy is called files/ and this name. |
| `etag` | text | yes | The mark of the file as it was copied. Another mark means it changed, and it is copied again. |
| `size` | integer | yes, else `0` | How big it is, in bytes. |
| `copied_at` | text | yes | When it was copied. |
| `gone_at` | text | no | When the daily backup no longer found the file. Empty: it is there. |

### service_control

Switches and the last runs of the older application service, and two switches for drafts of emails. The list is under "Keys of service_control".

- One row: one switch or note.
- Personal data: no.
- Kept: For good.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `key` | text, key | yes | The name of the switch or note. |
| `value` | text | yes | What is set. Holds: Only last_run and previous_run hold an object. The others hold one word or a time. |

### funnel_events

How many visitors did something on the public pages, for each day. Numbers only: nothing about the visitor is stored.

- One row: one step on one day.
- Personal data: no.
- Kept: For good.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `day` | text, key | yes | The day in Dublin. |
| `event` | text, key | yes | What was done. <br>`quiz_start`: The fit check was begun.<br>`quiz_complete`: The fit check was finished.<br>`cv_check`: The CV check was used.<br>`book_view`: The page for booking a call was opened. |
| `total` | integer | yes, else `0` | How often. It stops at 5,000 a day. |

### crm_daily_counts

How many forms of the website were turned away, for each day. The forms themselves are not kept.

- One row: one reason on one day.
- Personal data: no.
- Kept: For good.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `day` | text, key | yes | The day in Dublin. |
| `name` | text, key | yes | Why. <br>`bot`: A program filled it in, not a person.<br>`fake_email`: The address cannot exist.<br>`disposable_email`: An address that is thrown away after use.<br>`typo_email`: The address looked mistyped. |
| `total` | integer | yes, else `0` | How many. |

### signup_rate_limits

How often the same internet connection used a form in the last quarter of an hour, so nobody can send hundreds.

- One row: one form and one connection in one quarter of an hour.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: About half an hour. The next use of a form removes the old rows.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `bucket` | text, key | yes | A code made from the form and the internet address with a secret of the site. The address cannot be read out of it. |
| `window` | integer, key | yes | Which quarter of an hour: the number of quarters since 1970. |
| `attempts` | integer | yes | How often it was used in it. |

## Older application service: the tables

### delegated_work

The jobs the older application service found for a customer, and how far each one is. Once its CV is written, the job is also a role of the customer, with the same number.

- One row: one job for one customer.
- Personal data: yes.
- Kept: As long as the account. When the account is deleted, this goes too.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the job. The role made from it (matches) and its application have the same one. Points to [matches](#matches).id. |
| `candidate_id` | text | yes | The customer. Points to [candidates](#candidates).id. |
| `vacancy_key` | text | yes | A hash of the employer and the number of the job there. The same job comes to a customer once. |
| `vacancy_json` | text | yes | The job as it was found. Holds: company, role, location, url, email, questions, employerKey, requisition, active and more. |
| `state` | text | yes | How far it is. <br>`matched`: It fits and waits for its turn.<br>`skipped`: Left out. The reason says why.<br>`checking`: It was sent, and we wait for proof that it arrived.<br>`submitted`: Sent, and the employer confirmed it.<br>`emailed`: Sent as an email. No answer yet.<br>`action`: The customer or a teammate has to do a step first.<br>`issue`: Something is wrong. A teammate looks at it. |
| `reason` | text | yes | Why it stands there, in words the customer can read. |
| `permission_revision` | integer | yes | Which version of the customer’s answers and permission it was prepared with. Points to [application_permissions](#application_permissions).revision. |
| `next_at` | text | yes | When the service looks at it next. |
| `attempts` | integer | yes, else `0` | How often it had to be tried again. |
| `cv_id` | text | no | The CV that was written for it. Points to [application_cv_versions](#application_cv_versions).id. |
| `cv_hash` | text | no | A hash of that CV, checked before it is sent. |
| `cover_text` | text | no | The cover letter. |
| `confirmation` | text | no | What the employer confirmed it with, such as a number. |
| `action_url` | text | no | The page where the step has to be done. |
| `delivery_method` | text | no | How it was sent. <br>`gmail`: From the customer’s own mailbox.<br>`provider`: Through the partner who fills in the employer’s form. |
| `delivery_thread` | text | no | The number Google gave the conversation. Answers are found by it. |
| `delivery_address` | text | no | The mailbox it was sent from. |
| `delivery_day` | text | no | The day in Dublin it was sent. It counts towards the most a customer allows a day. |
| `send_started_at` | text | no | When the sending began. |
| `sent_at` | text | no | When it was sent. |
| `confirmed_at` | text | no | When the employer’s confirmation was seen. |
| `cover_hash` | text | no | A hash of the letter. |
| `provider_recruiter` | text | no | The address of the recruiter, if the partner told it. |
| `reply_next_at` | text | no | When the mailbox is searched for an answer next. |

### job_feedback

What a customer said about a job the older service found. Nothing writes it any more. The older service still leaves out what was marked, and the customer’s download shows it.

- One row: one job.
- Personal data: yes.
- Kept: As long as the account. When the account is deleted, this goes too.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `work_id` | text, key | yes | The job. Points to [delegated_work](#delegated_work).id. |
| `candidate_id` | text | yes | The customer. Points to [candidates](#candidates).id. |
| `value` | text | yes | What the customer said. <br>`useful`: A good suggestion.<br>`irrelevant`: It does not fit.<br>`already_applied`: The customer had applied already. |
| `at` | text | yes | When. |

### job_mail_events

What employers wrote about jobs of the older service, found in the customer’s mailbox or told by the partner.

- One row: one message about one job.
- Personal data: yes.
- Kept: As long as the account. When the account is deleted, this goes too.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `work_id` | text, key | yes | The job. Points to [delegated_work](#delegated_work).id. |
| `provider_id` | text, key | yes | The number of the message at Google or at the partner. It is read once. |
| `category` | text | yes | What the message is about. <br>`receipt`: They got the application.<br>`interview`: An invitation to an interview.<br>`interview-rescheduled`: The interview was moved.<br>`interview-cancelled`: The interview was cancelled.<br>`assessment`: A test to do.<br>`availability`: They ask when the customer has time.<br>`documents`: They want something more.<br>`offer`: A job offer.<br>`rejected`: A no.<br>`review`: It is not clear. A person reads it. |
| `received_at` | text | yes | When it came. |
| `subject` | text | yes | Its subject. |
| `meeting_json` | text | no | The meeting or the test, if one could be read out of it. Holds: start, end, timeZone, format, location, link, deadline. |
| `source_thread` | text | no | The number Google gave the conversation. |

### availability_replies

Answers with the customer’s free times that the older service sends by itself when an employer asks. Only for customers who allowed it.

- One row: one answer.
- Personal data: yes.
- Kept: As long as the account. When the account is deleted, this goes too.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the answer. |
| `work_id` | text | yes | The job. Points to [delegated_work](#delegated_work).id. |
| `candidate_id` | text | yes | The customer. Points to [candidates](#candidates).id. |
| `revision` | integer | yes | Which version of the customer’s answers and permission it was written with. A newer one stops it. Points to [application_permissions](#application_permissions).revision. |
| `address` | text | yes | Who gets it. |
| `reply_to` | text | yes | The mark (Message-ID) of the email it answers. |
| `subject` | text | yes | Its subject. |
| `availability` | text | yes | The free times, in the customer’s words. |
| `created_at` | text | yes | When it was written. |
| `status` | text | yes | How far it is. <br>`pending`: It waits to be sent. After 3 days it is not sent any more.<br>`checking`: It was sent. The service looks for it in the sent emails.<br>`sent`: It was found there.<br>`manual`: A person has to answer. |
| `source_thread` | text | no | The number Google gave the conversation. |

### vacancy_send_claims

Which job was applied for already, so a job that two sources list is applied for once.

- One row: one name of a job for one customer.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: As long as the account. When the account is deleted, this goes too.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `candidate_id` | text, key | yes | The customer. Points to [candidates](#candidates).id. |
| `identity_key` | text, key | yes | What the job is known by: req: with the employer and the number of the job, or url: with its address. |
| `work_id` | text | yes | The job that was sent. Points to [delegated_work](#delegated_work).id. |

### recruiter_message_claims

Which email belongs to which job, so one email never counts for two. ApplyJet looks here too, and leaves these emails alone.

- One row: one email.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: As long as the account. When the account is deleted, this goes too. One that could not be understood is taken out again at once.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `candidate_id` | text, key | yes | The customer. Points to [candidates](#candidates).id. |
| `message_id` | text, key | yes | The number Google gave the email. |
| `work_id` | text | yes | The job it belongs to. Points to [delegated_work](#delegated_work).id. |

### pilot_notice_deliveries

Emails of the test phase to our test persons. The script in our own Google account fetches and sends them. Only used while the site runs with its test settings.

- One row: one email to one person.
- Personal data: yes.
- Kept: As long as the account. When the account is deleted, this goes too.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the email, a line and the address. |
| `mail_id` | text | yes | The email it is a copy of. Points to [service_mail](#service_mail).id. |
| `recipient` | text | yes | Who gets it. |
| `subject` | text | yes | Its subject, with [Simulated] in front. |
| `body` | text | yes | Its text. |
| `created_at` | text | yes | When it was written. |
| `lease` | text | no | Which run of the script has it now. |
| `lease_until` | text | no | Until when. |
| `sent_at` | text | no | When it was sent. |

## Stored files

Files do not stand in the database. The site keeps them in its file store (`BUCKET`) and copies them every night into the backup store (`BACKUPS`).

| Name in the store | Store | Type | What it is | Kept |
| --- | --- | --- | --- | --- |
| `candidate-cvs/<id>` | `BUCKET` | PDF, up to 5 MB | A CV as PDF. The number is that of the customer’s own CV (candidate_cvs.id), or of a CV we wrote for a role (application_cv_versions.id). Points to [candidate_cvs](#candidate_cvs).id. | As long as its row. Then it waits in cv_cleanup or service_file_deletions, and goes within minutes or in the next night. |
| `candidate-cv-docx/<id>` | `BUCKET` | Word, up to 2 MB | The Word copy of a CV we wrote for a role. Employers’ forms get this one. Points to [application_cv_versions](#application_cv_versions).id. | As long as the CV for the role. |
| `candidate-letters/<id>.docx` | `BUCKET` | Word, up to 2 MB | The cover letter that belongs to a CV we wrote. Points to [cv_papers](#cv_papers).version_id. | As long as the CV for the role. |
| `candidate-letters/<id>.pdf` | `BUCKET` | PDF, up to 2 MB | The same cover letter as PDF. Points to [cv_papers](#cv_papers).version_id. | As long as the CV for the role. |
| `applydesk-proof/<customer>/<role>-<session>.jpg` | `BUCKET` | JPEG or PNG picture | The picture of an employer’s page after an application was sent. The name ends in -unconfirmed when the page showed no thank-you. Points to [applydesk_cloud_sessions](#applydesk_cloud_sessions).proof_key. | A year after the session was closed. Then the file goes and proof_key is emptied. |
| `d1/<day>.ndjson.gz` | `BACKUPS` | Text, one JSON object a line, packed with gzip | The database of one day. The first line says what is in it, every other line is one row: t is the table, r the row. Log-ins and data that can be fetched again are left out. | 30 days. |
| `files/<name>` | `BACKUPS` | The same as the file | The copy of a stored file, under its own name. ops_backup_files lists them. Points to [ops_backup_files](#ops_backup_files).key. | As long as the file. 30 days longer once the file is gone. |

## Keys

Some places hold many small things, each under a name. `<...>` stands for what the name is about, such as the number of a customer.

### Keys of crm_settings

| Key | What it says |
| --- | --- |
| `alerts` | Emails to the team when a form comes in. enabled, recipients (nobody: the owners), forms (on or off for each form), suspect (also for possible spam), dailyCap (the most a day). |
| `booking` | When people can book a call: days (0 is Sunday), start, end, minutes, buffer, noticeHours, bookableDays, blocked, dailyCap. On or off: calendar, reminders, busy. |
| `support` | When a person answers and how fast. hours: day (0 is Sunday), start and end, Irish time. replyTime: the promise in words. The library fills them in as {support_hours} and {reply_time}. |
| `tasks` | assignMail: does a teammate get an email when a task is given to them? |
| `channels` | The addresses of our own pages: linkedin, facebook, instagram, youtube, x. |
| `sheet` | enabled: does our Google script also write the forms into a Google Sheet? |
| `templates` | items: up to 20 ready replies of the team, each with id, name, channel, subject and body. |
| `spend` | The most a day: whatsappAi (answers written by AI) and cloudRuns (customers in the cloud). 0 stops them. digest: do the owners get the daily and the Monday email? |
| `applydesk` | The Apply queue: owner, parallel (customers at once), ownerWhatsapp, whose forms are filled in (windowFor) and sent (sendFor), whose facts OpenAI (gptFor) or any AI (aiFor) may read. Switches: cloudLive, cloudCodes, accountAccessLive. |
| `engine` | The settings of ApplyJet for everybody: customer and team. The names are in server/engine-settings.mjs. A customer can have their own in engine_settings. |
| `work` | How the team works: roleDays and messageDays (working days until something is due), daysOff (0 is Sunday), roleLimit (0 is none), mail and mailHour (the morning email), needsMail (an email when a role needs a person). |
| `company` | Our company, for the legal pages: legalName, croNumber, registeredAddress, location. |
| `launch_outside` | What an owner ticked off before the start, each with by and at: solicitor, licence, prices, payments, google, support-mail, job-mailbox, submissions-ok. |
| `whatsapp` | number, bot (does the assistant answer?), ai (may it use AI?), handoffTo (who hears of a chat that needs a person). |
| `workflow_canvas` | Where the boxes of the Workflow map stand: version, and nodes with x and y. |
| `outreach` | Emails to people who hire. firm, legal and address stand under each one. mornings, rest, perMailbox, perDay and follow: when and how many. everybody: also companies the customer never applied to. wordings: the texts. |
| `outreach_switch` | May these emails go out? on, by, at, and ticks (what the owner confirmed) or why (the reason it is off). |
| `bridge` | The last call of our Google script: lastSeen, quota (emails it may still send today), calendar, version. |
| `calendar_busy` | When our calendar is full: updatedAt, and busy, up to 300 pairs of start and end. |
| `records_sync` | How far forms and accounts were taken over into the contacts: since, ranAt. |

### Keys of kb_meta

| Key | What it says |
| --- | --- |
| `library` | A number that goes up with every publish, archive and step back. |
| `facts_ack` | The facts in the code an owner last looked at, each with a hash: area, retentionDays, services, booking, support. When a release changes one, the library shows which texts to check. |

### Keys of service_control

| Key | What it says |
| --- | --- |
| `lease` | Until when the older application service is working, a slash and a number. Only there while it works, so it never runs twice at once. |
| `last_run` | Its last run: at, discovery, discoveryFailure, failedSources, outcomes, trigger (scheduled or manual). |
| `previous_run` | The run before that one, with the same fields. |
| `integration:<name>` | enabled or paused, for one part of it: discovery, submission, replies, notifications. No row: enabled. |
| `pilot:source-incident` | There while the source of jobs of the test phase does not answer, so the email about it goes once. |
| `mail-drafts:funnel` | on or off: does the site write drafts to people who did the fit check or had a free call, but bought nothing? |
| `mail-drafts:support-ai` | on or off: does AI write a draft when mail comes to the support mailbox? |

### Keys of automation_state

| Key | What it says |
| --- | --- |
| `cursor:<event>` | Automations: the time of the newest row that was read for this kind of event. |
| `scan_next` | Automations: the kind of event to begin with next time. |
| `cleanup_day` | Automations: the day old runs and notes were last cleared. |
| `stuck_at` | Automations: the last look for steps that turned red, once an hour. |
| `light:<step>` | The last light of this step on the Workflow map. |
| `tick_done` | When the job that runs every 5 minutes last came to its end. The hourly look at the site reads it. |
| `tick_waiting` | Parts of that job that had no time to run, each with the minute since 1970 from which it waits. |
| `founder-day:<day>` | The daily work for the owners was begun: try: and how often, or failed: and how often. At most 3 times a day. |
| `founder-sent:<day or week>:<day>` | The email to the owners went out, and how: resend or gmail. |
| `refund-check:<purchase>` | The end of this purchase was checked for a refund. task: a task was made. interviews: and a number: there were enough. |
| `deletion-task:<customer>` | The task about a request to delete the account that has waited 21 days was made. |
| `ops-health-first-seen` | When somebody outside first asked how the site is, before it had looked at itself once. |
| `support-ai:<mail>` | asked: AI was asked for a draft to this mail. person: a person answers it. Goes after 7 days. |
| `push-key` | The pair of keys that signs alerts on phones. The private half is encrypted. |
| `telegram-bot` | The name of our bot on Telegram and its token, which is encrypted. |
| `live-relay` | The ID of the key for Cloudflare’s relay (the live view on mobile data) and its token, which is encrypted. |
| `work-day:<day>:<teammate>` | The morning email to this teammate: how often it was tried, then sent. Earlier days are removed. |
| `computer-mail:<computer or teammate>` | When the email about this computer went out, or the first steps to this teammate. |
| `computer-mail-try:<computer>` | How often that email failed. |
| `engine-settings:<computer>` | Names of settings only: unknown (this computer’s ApplyJet does not know them), more (we do not know them). |
| `scrape-studio` | The last call of Scrape Studio: at, agent, contract, readSince, open. |
| `scrape-studio:list` | Which version of the list of employers was taken over. |
| `scrape-studio:new:<kind> <name>` | A field, language or job board it sent that we do not know yet, and since when. At most 200. |
| `scrape-studio:rules` | Which version of the rules the stored jobs were read with: version, and done, or after (how far). |
| `scrape-studio:keep` | Which jobs are kept: keep (countries), days (how old an advert may be, 0 is any age), store (days after it was last seen), off (countries taken out) and offAt (when), by. |
| `jobs-fill` | How far the jobs that were found are compared with the customers. |
| `jobs-fill:<customer>` | The same for one customer: since, after, rev (which version of their wishes), day. |
| `details-tick:<customer>:<item>` | A teammate ticked this item off for the customer: at, by. |
| `details-ask:<customer>:<day>` | The email about details that are missing went out that day. |
| `google-connections` | How many people ever connected a Gmail. Google allows 100 while the app is not verified. |
| `connect-self:<customer>` | The email that asks to connect the mailbox. step: 0 not sent, 1 sent, 2 reminded, 3 a person has it. next: when to look again. told: what was said. |
| `connect-task:<customer>:<why>` | The task about it was made, for this reason. |
| `mailbox-ended:<customer>` | The mailbox that was connected at this time was ended on purpose, so nobody is asked to connect it again. With customer behind the time, the customer did it. |
| `mailbox-silent:<customer>` | The task about a mailbox without any mail for 2 days was made. Goes with the next mail. |
| `job-inbox-on` | When the first mail came to one of our addresses for customers. |
| `job-inbox-unknown` | How many mails came to such an address that nobody has. |
| `applydesk-open:<role>` | Somebody saw that this job is still open. Counts for 24 hours. |
| `applydesk-proof:<role>` | The proof of an application: a number, or what the page or the email said. |
| `applydesk-self-applied:<role>` | The customer applied for this job alone. |
| `applydesk-try:<role>:<time>` | How often a reminder to the customer about this role failed. |
| `applydesk-remind-at` | When the reminder to the team about waiting roles last went. |
| `applydesk-remind-try` | How often that reminder failed since. |
| `applydesk-remind-look` | When there was last nobody to remind. The next look is half an hour later. |
| `applydesk-remind-marked` | When the waiting roles were last marked for an older version of the site (applydesk_queue.reminded_at). |
| `applydesk-run-fail:<customer>` | The task about three failed runs in a row was made. Goes after a clean run. |
| `applydesk-mail:<customer>` | When this mailbox was last taken up for reading. |
| `applydesk-mail-cursor:<customer>` | Up to which time this mailbox was read to the end. |
| `applydesk-mail-pass:<customer>` | A reading that takes more than one run: at, after (where it goes on), failed. |
| `applydesk-unread:<customer>` | The task about a mailbox that could not be read for a day was made. Goes when it is read again. |
| `applydesk-seen:<hash>` | This mail was read. try: and a number: it failed so often. The hash is made of the customer and the mail. |
| `applydesk-mbox:<customer>` | When the customer was last asked to connect the mailbox again: at once, after 3 and after 10 days. |
| `applydesk-mbox-try:<customer>:<time>` | How often that email failed. |
| `applydesk-mbox-task:<customer>:<time>` | The task about it was made. |
| `applydesk-follow:<application>` | The task to ask this employer again was made, for this silence. |
| `applydesk_mail_at` | When the hourly look for applications without an answer was last finished. |
| `applydesk-pause-mail:<customer>` | The email that says paused waits 10 minutes, in case the pause was a mistake. Holds applydesk_autopilot.version. |
| `applydesk-start-mail:<customer>` | The email that says started waits for the next run of the 5-minute job. |
| `applydesk-pause-mail-try:<customer>` | How often one of these two emails failed. |
| `applydesk-digest-at:<teammate>` | When this teammate last got the list of roles that need a person. At most one an hour. |
| `applydesk-digest-seen:<teammate>` | Up to which time that list went. |
| `outreach-stop:<customer>` | No emails to people who hire go from this mailbox, and why. Until a teammate presses Send again. |
| `outreach-stopped:<customer>:<day>` | The task about that stop was made. |
| `outreach-wrong:<customer>:<day>` | The task was made that the customer’s helper is logged in to another Google account. |
| `outreach-bounces:<day>` | The task about too many addresses that do not exist was made. |
| `outreach-data:<mail>` | The task about a person who asked what we know of them was made. The number is that of outreach_mails. |
| `account-access:<customer>` | Nothing writes it any more. An older permission to use the customer’s LinkedIn or Indeed. The customer’s download shows it. |
| `applydesk-reply:<application>` | Nothing writes it any more. The task about an answer of the employer was made. |
| `applydesk-weekly:<customer>` | Nothing writes or reads it any more, like applydesk-weekly-try: and applydesk-code-ask:. Marks of emails that are no longer sent. |

### Keys of STUDIO

| Key | What it says |
| --- | --- |
| `run` | What Scrape Studio is working on: which request, and how far it is. |
| `trying` | The pieces that were begun and are not finished. When a step dies, the next one sees here which piece it was. |
| `came` | How many new jobs came today: day (in UTC) and n. |
| `fill:<board>` | Jobs of this board whose advert is still to be opened. |
| `left:<board>` | Adverts of this board that were left out, and why, so they are not opened again. |
| `robots:<site>` | What this website lets programs read (its robots.txt). Asked again after a day. |

### Keys of application_permissions.profile_json

| Key | What it says |
| --- | --- |
| `name, phone, city, linkedin, portfolio` | Who the customer is and where to find them. linkedin and portfolio are web addresses. |
| `roles, locations, industries, exclusions` | What they look for, as text with commas: job titles, places, industries, and employers to leave out. |
| `workModes, employmentTypes, programmeTypes, seniority` | What kind of job, as text: at home or in the office, the contract, a graduate programme or an internship, and the level. |
| `facts, skills, experience, answers` | What a CV and a form may say: confirmed facts, skills, years of experience, and answers to use again. |
| `minimumPay, expectedPay` | The least they want and what to write in a form, whole amounts for a year in the money of country (EUR for IE). |
| `authorised, sponsorship, workRight` | authorised: yes or no, may they work in Ireland? sponsorship: needs or no. workRight: the same in their own words. |
| `visaType, visaExpiry` | citizen, eu-eea-uk, stamp-4, stamp-1g, stamp-2, critical-skills, general-employment, other (its name stands in workRight) or none (no permission yet). Stamps and the two permits: Ireland alone. visaExpiry: until when it is valid. |
| `noticePeriod, startDate, availability, commute` | noticePeriod: immediate, 1-week, 2-weeks, 1-month, 2-months or 3-months. startDate: a day. The others are free text. |
| `availabilityReplies` | true or false: may the older service send their free times when an employer asks? |
| `currentTitle, currentEmployer` | The job they have now. |
| `educationLevel, educationSubject, educationSchool, educationYear` | The highest education: secondary, certificate, bachelor, master, phd or other, then the subject, the school and the year it ended. |
| `languages` | A list, each with language and level (A1 to C2, or native). |
| `relocate, drivingLicence` | yes, no or empty. |
| `diversity` | prefer-not: forms get “prefer not to say”. answer-own: the team asks the customer each time. |
| `mail` | How often they want an email: each, digest or none. |
| `dailyLimit` | The most applications a day, 1 to 20. |
| `country` | The country that roles, locations, permission and pay above are for, two letters. IE for everybody who never chose one. |
| `lives` | The country they live in, two letters. It gives a phone number without a code its code. Empty: not known. |
| `more` | Up to 7 further countries they look for work in, each with its own country, locations, authorised, visaType, visaExpiry, workRight, sponsorship, expectedPay and minimumPay. They count for jobs there alone (landOf, dist/countries.js). |
| `jobWantedAt` | When roles and locations were last saved. After 120 days the customer is asked whether they are still right. |
