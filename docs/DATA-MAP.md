# The data map

<!-- Written by scripts/data-map.mjs. Change the words in docs/data-map.json, never here. -->

What GradHarbour stores: every table and column of the database, every stored file, and the settings that stand under a name. It is written for people and for AI helpers who have to understand the data without reading the code.

State: 124 tables with 1,335 columns, after the migration `0073_database_page`.

## How to read this page

- The tables stand in groups. Pick the group that fits your question, then the table. Every name is a link.
- Every table says what it holds, what one row is, whether it has personal data, how long it is kept and what removes it, and where Operations > Database shows it.
- **Personal data**: `yes` is a name, an address, a phone number or the words of a person. `some` is only a number or a team address that leads to a person. `no` is nothing about a person.
- **Must be filled** comes from the database: `yes` means that a row without it is refused. A code behind it is what stands there when nobody says anything.
- Codes stand in this type: `active`. The site saves the code, and the pages show words for it. A code that is not listed here is refused by the database, or is not written by any code.
- **Points to** names the table and column where the same number stands.
- To change the words, edit `docs/data-map.json` and run `node scripts/data-map.mjs`. A migration needs its lines there too: `server/check-data-map.mjs` says which ones.

## Groups

- **People** (24). Customers and their form, leads, calls, contacts, companies, and the people who hire. [candidates](#candidates), [candidate_profiles](#candidate_profiles), [candidate_search_preferences](#candidate_search_preferences), [candidate_links](#candidate_links), [customer_addresses](#customer_addresses), [customer_facts](#customer_facts), [customer_setups](#customer_setups), [onboarding_drafts](#onboarding_drafts), [application_permissions](#application_permissions), [application_permission_events](#application_permission_events), [service_deletion_requests](#service_deletion_requests), [funnel_leads](#funnel_leads), [intro_calls](#intro_calls), [early_access_signups](#early_access_signups), [crm_people](#crm_people), [crm_companies](#crm_companies), [crm_activities](#crm_activities), [crm_deals](#crm_deals), [crm_lists](#crm_lists), [crm_imports](#crm_imports), [crm_suppressions](#crm_suppressions), [hiring_contacts](#hiring_contacts), [hiring_contact_optouts](#hiring_contact_optouts), [hiring_contact_sends](#hiring_contact_sends)
- **Messages** (0). What people write to us, and what we answered: the website, the customer page, the support mailbox, WhatsApp, and employers. 
- **Emails** (0). What the site sends, and the mailboxes customers connected. 
- **Jobs** (0). Jobs that were found, the roles chosen for a customer, and what became of every application. 
- **Files** (0). The CVs and letters. The files themselves stand in the file store, here is what is known about them. 
- **Team** (0). Who works here, their tasks and notices, and the log of everything that was done. 
- **Log-in** (5). Who is logged in, and the passwords. [account_sessions](#account_sessions), [account_login_attempts](#account_login_attempts), [account_email_codes](#account_email_codes), [account_passwords](#account_passwords), [account_password_failures](#account_password_failures)
- **Services** (0). What a customer bought, and what we owe them for it. 
- **ApplyJet** (0). The work of applying: the queue of the team, the computers and agents that help, and the rules they follow. 
- **Settings** (0). What an owner can change without a programmer: settings, automations, and the library of answers. 
- **Running the site** (0). Alerts, backups, counts and the switches of the site itself. 
- **Older application service** (0). Tables of the first way of applying, from before ApplyJet. Some are still used, others only keep what happened then. 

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
| Money | Euro cents as a whole number where the name ends in _cents. The pay a customer wants is in whole euro for a year. |
| _json | JSON as text. The line of the column says what the list or object holds. |
| _by | Who did it: the email of a teammate, customer, agent: and a name, or a word for a part of the site such as automation or website. |
| _hash | A sum that works one way only (SHA-256). It shows that two things are the same, and what went in cannot be read out of it. |
| _enc, encrypted_ | Encrypted with a key that is not in the database. Only the site itself can open it. |
| version, revision | Goes up by 1 at every save. Who saves has to name the one they saw, so two people never save over each other. |
| lease_id, lease_until | Who works on the row now, and until when. After that time somebody else may take it. So nothing is done twice, and nothing is stuck. |
| assignee_email, given_by | The teammate who has the work, and the one who gave it. Empty: it is with the teammate who looks after the customer (candidates.lead_email). |
| shelf | What the Database page did with the row: empty is in use, archived is put away, deleted is in the bin for 30 days. Every list of the site leaves out rows with a shelf. |
| Empty | NULL: not known, not set, or it does not apply. In a column that must be filled an empty text says the same. |
| Email addresses | Compared without looking at capitals. Most tables save them in small letters. |
| After a deletion | The activity log keeps its lines and writes deleted-account where the customer stood. Notes and tasks of the team lose the name. |

## People: the tables

### candidates

Everybody with an account. Who has, or had, a paid service (customer_services) is a customer. The name is not here: it stands in the profile (candidate_profiles, else profile_json).

- One row: one account.
- Personal data: yes.
- Kept: As long as the account. An owner deletes it after a request or on the Database page, and everything that hangs on it goes too.
- On the Database page: Customers, Accounts without a service.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `id` | text, key | yes | The number of the customer. Other tables call it candidate_id. The rules say how it is made. |
| `email` | text | yes | The address the customer signs in with. No two accounts have the same one, whatever the capitals. |
| `created_at` | text | yes | When the account was made. |
| `lead_email` | text | no | The teammate who looks after this customer. Work without a teammate of its own counts as theirs. Empty: nobody yet. |

### candidate_profiles

The main answers of the customer’s form as columns, so that lists and searches can read them. A copy: the full form is profile_json in onboarding_drafts or application_permissions.

- One row: one customer who saved the form.
- Personal data: yes.
- Kept: As long as the account. It goes when an owner deletes the account.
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
- Kept: As long as the account. It goes when an owner deletes the account.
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
- Kept: As long as the account. It goes when an owner deletes the account.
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
- Kept: As long as the account. It goes when an owner deletes the account.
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
- Kept: As long as the account. It goes when an owner deletes the account.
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
- Kept: As long as the account. It goes when an owner deletes the account.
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
- Kept: As long as the account. It goes when an owner deletes the account.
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
- Kept: As long as the account. It goes when an owner deletes the account.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `candidate_id` | text, key | yes | The customer. Points to [candidates](#candidates).id. |
| `revision` | integer, key | yes | The number of the change, as in application_permissions. |
| `mode` | text | yes | How the switch stood after it: active, paused or withdrawn. |
| `occurred_at` | text | yes | When it changed. |

### service_deletion_requests

Customers who asked us to delete their account. From then on nothing more is sent for them or to them. After 21 days the owner gets a task, from day 28 the site shows an alert.

- One row: one customer who asked.
- Personal data: some: only numbers or team addresses that lead to a person.
- Kept: Until an owner deletes the account. There is no way to take the request back on the site.
- On the Database page: not shown.

| Column | Type | Must be filled | What it holds |
| --- | --- | --- | --- |
| `candidate_id` | text, key | yes | The customer. Points to [candidates](#candidates).id. |
| `requested_at` | text | yes | When they asked. |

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
- Kept: No fixed end. It goes when a teammate deletes it, 30 days after that, or when the person is erased.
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
- Kept: No fixed end. It goes when a teammate deletes it, 30 days after that, or when the account is deleted.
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
- Kept: No fixed end. It goes when a teammate deletes it, 30 days after that.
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
| `kind` | text | yes | What kind of entry. <br>`note`: A note.<br>`email`: An email somebody wrote down.<br>`call`: A phone call.<br>`meeting`: A meeting.<br>`linkedin`: Something on LinkedIn.<br>`social`: Something on another network.<br>`import`: Added by an upload.<br>`stage`: The stage was changed.<br>`merge`: Two records were merged.<br>`edit`: The record was changed. |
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

### hiring_contacts

People and inboxes at companies that hire, with their work address only. Rounds of emails for customers go to them. They come from an upload of the team or from our contact finder.

- One row: one work address.
- Personal data: yes.
- Kept: 2 years after the last change, a year after the last email to them, 30 days when a person of an upload never got one. Who says no goes at once.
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
- Kept: As long as the account. It goes when an owner deletes the account.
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

## Emails: the tables

## Jobs: the tables

## Files: the tables

## Team: the tables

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
- Kept: As long as the account. It goes when an owner deletes the account.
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

## ApplyJet: the tables

## Settings: the tables

## Running the site: the tables

## Older application service: the tables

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
