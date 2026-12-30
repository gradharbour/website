# Funnel and customer services

This adds to the existing site and engine. Nothing here sends employer applications. Real employer submissions stay disabled.

## Public funnel

| Piece | Files | Data | Check |
| --- | --- | --- | --- |
| Fit check (5 questions, result from the person's own dates; 4 for EU, EEA, Swiss, UK and Irish citizens and for people who live outside Ireland, who are asked no dates). Someone outside Ireland is saved with country `IE`, because the column holds only `IE` or `UK`: `funnelCountryName` reads the country with the visa answer | `dist/fit-check.*`, `server/funnel.mjs` | `funnel_leads`, plus a `public_enquiries` row for Website messages | `check-funnel.mjs` |
| Resume a part-finished fit check | `dist/fit-check.js` (answers in `localStorage` on the device only, cleared on completion) | none on the server | `check-funnel-growth.mjs` |
| Intro-call booking. By default Mon to Fri 10:00 to 18:00 Europe/Dublin, next 14 weekdays, 2 hours notice, 24 a day; the owner changes the hours in Operations > Settings (`docs/CRM.md`) | `dist/book-call.*`, `server/funnel.mjs`, `server/crm-booking.mjs` | `intro_calls` (unique index stops double booking) | `check-funnel.mjs`, `check-crm.mjs` |
| Next three free times, WhatsApp button, next steps after booking | `dist/book-call.*` (the number comes from `/api/site-info`) | none | `check-funnel-growth.mjs` |
| CV checker results by email | `dist/cv-lead.js`, `server/funnel-growth.mjs` | `funnel_leads` with `source='cv-check'` and `cv_score`. Only the score and the fix sentences are sent; the CV stays in the browser | `check-funnel-growth.mjs` |
| Anonymous step counts | `POST /api/funnel-event` | `funnel_events` (day, event, total). No personal data, no cookies, no third-party analytics | `check-funnel-growth.mjs` |
| Prices, founding-member offer, testimonials | `dist/funnel-config.js`, `dist/pricing.js` | none | `check-funnel-growth.mjs` |

### Switches in `dist/funnel-config.js` (all off)

- `showPrices: false`. The prices in `services` are marked PLACEHOLDER. Akshay must approve the offer and prices first (COMPANY.md).
- `foundingOffer.show: false`. The text is a placeholder.
- `testimonials: []`. Add real clients only, with written permission and a `permissionDate`; an entry without one is not shown (docs/compliance.md).

The WhatsApp number is not set here. It comes from `/api/site-info` (`docs/WHATSAPP.md`).

## Mail

The website queues its emails in `crm_jobs`: booking confirmations, reminders, move and cancel emails, form alerts and task emails (`docs/CRM.md`). They go through Resend (`GRADHARBOUR_RESEND_KEY`), or through the company Gmail once its bridge is connected (`GRADHARBOUR_BRIDGE_KEY`), which also makes the calendar events with Google Meet links. The rest of this section is the older path, used only with neither key.

With neither key, every lead and booking uses the existing `booking_mail` queue and `docs/booking-mail.gs`:

- Fit check: the existing contact acknowledgement (`enquiry_kind='contact'`).
- CV check: the same `contact` row, sent as "Your GradHarbour CV check results" with the person's score and fix list. The claim reads them back from the request (`cvCheckResults` in `server/mail.mjs`) and keeps only the fix sentences the CV check can show (`CV_CHECK_FIXES`, compared with `dist/cv-score.js` by `check-funnel-growth.mjs`). With no known fix the person gets the plain acknowledgement.
- Intro call: staff and customer confirmations (`enquiry_kind='intro-call'`) with the call time.
- 1-on-1 session from the dashboard: staff and customer confirmations (`enquiry_kind='follow-up'`).

Redeploy `docs/booking-mail.gs` in the company mailbox's Apps Script project so it knows the `intro-call` and `follow-up` kinds. Until then those rows wait in the queue. An older copy of the script sends CV check requests the plain acknowledgement, and the script must use `SITE = 'https://gradharbour.com'`.

`server/funnel-emails.mjs` holds 18 templates and a renderer that escapes HTML, rejects unsafe links and throws on a missing variable. No template sends on its own. While an owner has switched **Funnel email drafts** on (Operations > Messages > Emails to approve; off by default), `server/customer-mail.mjs` makes drafts on the 5-minute tick for `fit-nurture-*` and `post-call-*` (marketing: only with `marketing_opt_in=1`, not for the older leads saved with country `UK`, one tip series per email address, with a signed `/api/unsubscribe` link, `List-Unsubscribe` and `List-Unsubscribe-Post` headers (one-click, RFC 8058) and the registered postal address; opening the link shows one Unsubscribe button, and pressing it stops tips and offers to that email address and takes the opt-in off their Contacts record) and `intro-call-no-show`. An email that names Ireland or an Irish office (now the sponsorship tip and the end date tip) is not drafted for a person who answered "I live outside Ireland"; they get the other tips. No draft is made for a form held as spam, or for a person marked Do not contact in Contacts; if they are marked later, the waiting draft can only be discarded. A team member reads each draft and presses Send or Discard. A draft can wait, so its text names no "today" and counts no days. `fit-result`, the call confirmation and reminders, `onboarding-cv-reminder` (the site sends its own set-up reminder) and `referral-ask` are not made. The events:

| Event | Templates |
| --- | --- |
| Fit check finished | `fit-result`, then `fit-nurture-1-<blocker>`, `fit-nurture-2-week`, `fit-nurture-3-timeline`, `fit-nurture-4-last` (marketing: only with `marketing_opt_in=1`) |
| Intro call booked | `intro-call-confirmation`, `intro-call-reminder-24h`, `intro-call-reminder-1h` |
| Call marked no-show | `intro-call-no-show` |
| Call marked showed up | `post-call-1-recap`, `post-call-2-questions`, `post-call-3-close` |
| Customer without a CV after sign-up | `onboarding-cv-reminder` |
| Deliverable delivered | `referral-ask` |

## Customer services on the existing engine

| Service | Where | Check |
| --- | --- | --- |
| Apply through the application service | His `application-service.mjs` and `application-jobs.mjs`, unchanged; submissions stay disabled and test mail goes to the company inbox only | `check-application-service.mjs` |
| CV keyword match per tailored CV | `serviceDocument` scores the CV lines against the job title and listed requirements as whole phrases; stored in `application_cv_versions.ats_score` and `ats_missing_json`. For the team only: no page and no report of a customer has a score | `check-customer-services.mjs` |
| CV and LinkedIn deliverables | `service_deliverables`; customers read them in `/api/progress` (what is begun or what a service includes), founders write `PUT /api/staff/candidates/:id/deliverables` (audited) | `check-customer-services.mjs` |
| Permission dates | `candidate_search_preferences.permission_type` and `permission_end`, self-declared; days left in both dashboards with official links. Matching already skips jobs without sponsorship for people who need it (`serviceReason`) | `check-customer-services.mjs` |
| 1-on-1 sessions | `/api/sessions` on the intro-call slot engine (`intro_calls.kind='session'`) | `check-customer-services.mjs` |
| Progress | `/api/progress` (timeline per job, up to 500 roles, the ones with an application first) and `/api/staff/progress` (who is behind, the lines for "For the firm"; up to 200 accounts, paying and waiting customers first, and `totalAccounts`) | `check-customer-services.mjs`, `check-command-centre.mjs` |
| Overview | `/api/staff/overview` (totals, up to 200 applications with due follow-ups, interviews and offers kept, and `pipelineTotal`); `?customer=<id>`, `?sent=<day>..<day>`, `?reply=yes` or `no` and `?source=<name>` or `none`, alone or together, give the applications that fit, up to 500, and how many there are. `weeks` holds the last 8 weeks from Monday, with the applications sent in each and how many of those were answered: the numbers of the graph, and each is the length of the list that `sent` and `reply` give. The reply rate is the share of the applications sent in the last 30 days that got a reply; an interview or an offer counts as one, a receipt does not. Interviews and offers of the last 30 days count the first message or mark, and an offer counts as an interview too | `check-command-centre.mjs`, `check-charts.mjs` |
| Weekly and monthly reports | `/api/me/reports`, `/api/report/weekly`, `/api/report/monthly`, and the same under `/api/staff/candidates/:id/` (`docs/CRM.md`, "Customers: weekly and monthly reports") | `check-customer-reports.mjs` |

## Founder views

Owner only, in `staff.html`: Fit check leads (with Mark quote sent), Customer progress, Funnel (30 days: started, finished, leads, calls, showed up, customers; leads by source; follow up today: booking not completed after one hour, no-shows, quotes sent over three days ago; calls waiting for an outcome). Booking staff keep Website messages only.

## Migrations

- `0014_funnel_leads`: `funnel_leads`, `intro_calls`.
- `0015_customer_services`: keyword match columns, permission columns, `service_deliverables`, session columns on `intro_calls`.
- `0016_funnel_growth`: lead source, CV score and quote date; `funnel_events`.
