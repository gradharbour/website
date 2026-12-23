# Staging run

Akshay's QA list of 9 Dec 2026 asks us to run the main journeys from start to finish on staging. This page says which parts the local checks already prove, and which parts only a hosted staging copy with real accounts can prove.

**There is no hosted staging copy yet.** `wrangler.jsonc` has one Worker only: the live site. To make one, we need Deepak's OK (see "Setting up staging" at the end).

The local checks (`server/check-*.mjs`) run the built Worker with an in-memory database, an in-memory file store and test sign-in headers. They prove the rules. They cannot prove real Google sign-in, real email, real Calendar and Meet links, real R2 files or real D1 timing.

## Enquiries and booking

| Journey | Proved locally by | Still needs staging |
|---|---|---|
| Contact form, fit check, written request and booking each appear once in Operations, with the right details | `check-form-details.mjs`: one inbox card for each form, with its fields. `check-crm.mjs`: each form once on the timeline. | The Operations page in a browser. |
| The reply goes from the company mailbox | The Apps Scripts in the gradharbour@gmail.com account send the mail: `docs/crm-bridge.gs` when `GRADHARBOUR_BRIDGE_KEY` is set, otherwise `docs/booking-mail.gs`. Replies go to `GRADHARBOUR_PUBLIC_EMAIL`. `check-crm.mjs` and `check-funnel.mjs` check the mail queue. | A real email, sent by the scripts in Google. |
| The Calendar and Meet links work | `check-crm.mjs`: the calendar job, the Meet link in the confirmation, and the calendar file when there is no Meet link. The Meet link in the check is made up. | A real Calendar event and Meet link. |
| Moving or cancelling a booking updates both sides | `check-crm.mjs`: the guest moves or cancels from the email link, staff cancel, the calendar is updated and the guest gets an email. | Customers' paid sessions (`/api/sessions`) being moved and cancelled. The staff page after a guest moves. |
| Two accounts book the same slot | `check-customer-services.mjs`: the second account gets 409. `check-funnel.mjs` and `check-crm.mjs` do the same for free calls. | Two bookings at the same moment on the real database. |

## Customer account and CV

| Journey | Proved locally by | Still needs staging |
|---|---|---|
| Sign up with Google, log out and come back | `check-application-service.mjs` with a mock Google, `check-email-login.mjs`, and `check-security.mjs` for logging out. | Real Google consent, the return address and cookies. |
| Save a profile, upload a CV, replace it and download it | `check-form-details.mjs` and `check-application-service.mjs`: the downloaded file is the same as the uploaded one. | Replacing a CV and removing the old copy are not checked yet. The real R2 store. |
| Export account data and delete the account | `check-application-service.mjs`: deletion request, export, owner approval, then files and records are gone. `check-agent-link.mjs` does the same for its records. | What is inside the export file. Real R2 deletion. |
| Two accounts see only their own records and files | `check-customer-services.mjs`, `check-command-centre.mjs`, `check-agent-link.mjs`, and `check-application-service.mjs`: another account's CV gives 404. | Two real Google accounts. |
| An unsupported file and an oversized file | `check-application-service.mjs`: a Word file or an image gets 415, a file over 5 MB gets 413, a broken PDF gets 422, and nothing is stored. | The real R2 store. |

## Jobs and applications

| Journey | Proved locally by | Still needs staging |
|---|---|---|
| One vacancy from shortlist to tailored CV, approval, sending, employer reply and interview | `check-application-service.mjs` and `check-agent-link.mjs`, with a mock provider, Gmail and Greenhouse. | Nothing more while real submissions stay off. |
| Customer and staff views show the same status | `check-agent-link.mjs`, `check-customer-tracking.mjs`, `check-customer-services.mjs` and `check-application-service.mjs`. | One look at every status, side by side, in a browser. |
| Retries do not make duplicates | `check-application-service.mjs`, `check-agent-link.mjs`, `check-crm.mjs` and `check-funnel.mjs`. | The duplicate protection of the real provider and of Gmail. |
| Pausing and stopping stop pending sends | `check-application-service.mjs`, `check-agent-link.mjs` and `check-customer-tracking.mjs`. | Work that is already being processed, or mail that is already queued, when the customer pauses. |
| Real employer submissions stay off | `check-application-service.mjs`: `wrangler.jsonc` keeps `GRADHARBOUR_SUBMISSIONS_ENABLED` at "false", and nothing is sent unless it is exactly "true". | Check the live setting in the Cloudflare dashboard. |

## Founder dashboard and email

| Journey | Proved locally by | Still needs staging |
|---|---|---|
| Owner, admin and booking staff see and change only what they may | `check-staff-roles.mjs`, `check-crm.mjs`, `check-funnel.mjs` and `check-command-centre.mjs`. | A real Google sign-in for each role. |
| Removing a teammate's access | `check-staff-roles.mjs` and `check-crm.mjs`: no staff pages or data after removal. | The removed person's real session. |
| Alerts, weekly and monthly reports arrive once | `check-crm.mjs`, `check-customer-tracking.mjs` (the Monday run twice), `check-customer-reports.mjs` and `check-application-service.mjs`. | The no-resend guard in `docs/crm-bridge.gs`, which runs only in Google. |
| Failed sends are visible | `check-customer-tracking.mjs`: the failed state and the Gmail error show to staff. `check-crm.mjs`: the error is stored. | The failed-jobs count in Settings. Failures of the booking-mail script. |
| The company Gmail trigger uses the right account | The repository has no Gmail webhook and no "connection ID". Gmail work runs as Apps Script timers, every 5 minutes, in the gradharbour@gmail.com account (`docs/crm-bridge.gs`, `docs/booking-mail.gs`). | Akshay: which tool sent the webhook events with the other connection ID? It is outside this repository. |

## Database, deployment and recovery

| Journey | Proved locally by | Still needs staging |
|---|---|---|
| The local and GitHub checks use the same Node version | `.nvmrc` says Node 24. The GitHub checks read it, and `server/build.mjs` warns when another version runs. Before, GitHub used Node 22 and local checks used Node 24. | Nothing. |
| The staff inbox and Operations work on a hosted copy | Nothing. | All of it. |
| Back up the database and CV files, check for duplicate emails, restore into staging, roll back | `docs/RELEASE.md` (export before a migration, deploy, roll back) and `docs/HOSTING.md`. No script backs up the CV files in R2 yet. The restore drill is still open (`docs/RELEASE.md`). | The full drill. |
| Record the approved commit and the live version | `/api/version` shows the commit the live site was built from, and `docs/RELEASE.md` says how to record it. | Nothing. |

## Final browser check

Pull requests 24 and 25 ran real-click tests in desktop Chrome, Android Chrome (Pixel 7) and iPhone Safari (WebKit) on local copies: footer, forms, legal pages and keyboard use. Still to do, on staging with real sign-in: the signed-in dashboards, text scaling, error messages on a slow network, and page speed of the homepage media and the booking form.

## Setting up staging

This needs a founder's written OK (Akshay or Deepak), because it creates new Cloudflare resources:

1. A second Worker (for example `gradharbour-staging`) with its own D1 database and R2 bucket, on its `workers.dev` address only.
2. No cron trigger. Run the daily and weekly jobs by hand.
3. `GRADHARBOUR_SUBMISSIONS_ENABLED` stays "false". Mail goes only to our own test addresses.
4. Google sign-in with test users only.
5. Restore a copy of the live database export into it, then run the journeys above with test accounts. That copy holds customers' personal data: only staff may open staging, and we delete the copy when the drill is done.
