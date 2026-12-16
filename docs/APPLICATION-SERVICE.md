# GradHarbour application service

## Current rollout

The Ireland pilot uses GradHarbour's existing customer sign-in, D1 data and private CV bucket. Customers can configure a daily application cap of 1–20. Customers can review extracted PDF text, confirm facts and settings, then grant or withdraw permission. A replacement CV requires confirmation again. Existing website booking delivery remains in Google Apps Script, which checks its queue about every five minutes. Approved booking staff share the Website messages queue and can mark requests Replied or Closed.

Application data export is a JSON record. Original and tailored documents are available from the private CV links. Deletion immediately withdraws permission. The primary owner can complete the deletion from Operations after uncertain submissions resolve. This removes GradHarbour account rows and CV objects. External employer records and provider-held copies have their own deletion processes.

## Connect a dedicated Gmail mailbox

Enable Gmail API in a GradHarbour-owned Google Cloud project. Create a Web OAuth client, set the exact published callback to
`https://gradharbour.com/api/application-service/mailbox/callback` and add a controlled test mailbox.
Set the host secrets GRADHARBOUR_GOOGLE_CLIENT_ID, GRADHARBOUR_GOOGLE_CLIENT_SECRET and GRADHARBOUR_JOB_MAILBOX_KEY
(the last is a stable random encryption secret of at least 32 characters). Complete Google's consent and verification requirements before letting customers connect.
The site requests gmail.send and gmail.readonly. It reads only tracked application threads or searches Sent for an exact message ID when delivery is uncertain.
Refresh tokens are encrypted at rest and removed from the local grant on disconnect. Employer-sent Gmail updates need a tracked thread, the employer-listed recipient
and a matching DMARC pass. Uncertain replies appear in Operations. The Gmail path does not infer a meeting time from free text. For an authenticated reply in a tracked thread, a standing availability answer can be sent only when the customer approves it, the automated submission and availability switches are enabled, and the request is general. Date-specific requests stay with the customer.
Application email delivery and employer confirmation are separate recorded states.

## Hosted Ireland pilot

The pilot uses the separate [GradHarbour Ireland Pilot](https://gradharbour-ireland-pilot.akshaykumardbs1.chatgpt.site) Site with its own database and private CV bucket. Use a fresh GradHarbour account through direct Google sign-in, a separate dedicated Gmail, and three approved founder sign-ins and alert addresses. The controlled recipient and simulated recruiter is `gradharbour@gmail.com`. Use a fictional candidate and CV.

Direct account sign-in requests `openid email profile`. Create a separate Google Web client for it with redirect URI `https://gradharbour-ireland-pilot.akshaykumardbs1.chatgpt.site/auth/google/callback`. In protected staging settings set `GRADHARBOUR_ACCOUNT_SIGN_IN=google`, `GRADHARBOUR_ACCOUNT_ORIGIN=https://gradharbour-ireland-pilot.akshaykumardbs1.chatgpt.site`, and the protected `GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_ID` and `GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_SECRET`. Add the pilot account and founder Google addresses as test users if the OAuth audience is External / Testing. The pilot worker checks its own account allowlist after Google verification. Before a customer visits, configure staging ingress to let unauthenticated requests reach the worker while keeping customer and staff data behind GradHarbour sign-in. Test anonymous and wrong-account access first. Use a fresh staging account. Existing production customers require a separate verified account-linking migration before enabling direct sign-in on production. For the purchased domain, register both callbacks on the final HTTPS origin and update the origin setting before rollout.

In the GradHarbour Google Cloud project, enable Gmail API. In Google Auth Platform, set up External / Testing consent, add the dedicated Gmail as a test user, and register a Web application client with this exact redirect URI:

```text
https://gradharbour-ireland-pilot.akshaykumardbs1.chatgpt.site/api/application-service/mailbox/callback
```

In Data Access add `https://www.googleapis.com/auth/gmail.send` and `https://www.googleapis.com/auth/gmail.readonly`. Enter the client ID and secret directly in the pilot Site's protected settings using the names above. Generate a separate stable mailbox encryption secret. External test-user grants for these scopes expire after seven days.

Set `GRADHARBOUR_MODE=pilot`, `GRADHARBOUR_SUBMISSIONS_ENABLED=false`, and `GRADHARBOUR_AVAILABILITY_REPLIES_ENABLED=false`. Set `GRADHARBOUR_CONTROLLED_PILOT` as protected JSON with `candidate`, `mailbox`, `recruiter` (the company Gmail), `board` (intercom), `jobId` (8336999 while open) and `employer` (Fin). The public board is read-only. Enable pilot delivery with `GRADHARBOUR_PILOT_DELIVERY_ENABLED=true` after the accounts and open vacancy are verified. Enable notices with `GRADHARBOUR_PILOT_COMPANY_MAIL=true` after confirming the three permitted founder addresses and shared dashboard access. Configure those addresses in `GRADHARBOUR_INTERVIEW_RECIPIENTS`, and grant owner or booking access for each.

For private staging, store the pilot Site service access token in the scheduler secret `GRADHARBOUR_SITE_ACCESS`. Give the scheduler the staging origin and its separate run and health secrets. For notice delivery, the company Apps Script uses staging-only properties `CONTROLLED_PILOT_MAIL_KEY` and `CONTROLLED_PILOT_SITE_ACCESS`. Set the same mail key as `GRADHARBOUR_BOOKING_MAIL_KEY` on staging. Set `ENABLE_CONTROLLED_PILOT_MAIL=true` only after verifying the staging outbox. The existing booking queue retains its own origin, key and five-minute trigger.

The pilot can use a separate company-owned Apps Script project for both scheduling and notices. Put `operations/ireland-pilot.gs` in the project and set Script properties `PILOT_RUN_KEY` (the staging `GRADHARBOUR_SERVICE_RUN_KEY`), `PILOT_MAIL_KEY` (the staging `GRADHARBOUR_BOOKING_MAIL_KEY`), `PILOT_SITE_ACCESS` (only while the host requires service access), and `PILOT_NOTICE_RECIPIENTS` (the approved test customer and any verified founders). Authorise and run `installIrelandPilot` once from the company mailbox. Confirm its five-minute trigger under Triggers and check the first two scheduled runs under Executions and Operations. To avoid duplicate scheduling and mail, use this project as the sole pilot scheduler and sender when enabled. The production booking script is separate.

For browsers without a ChatGPT session, prepare `GRADHARBOUR_STAGE_ACCESS_REQUIRED=true` and a random 64-character hexadecimal `GRADHARBOUR_STAGE_ACCESS_KEY` in protected staging settings. Deploy and verify the invitation gate before changing staging ingress. Keep the staging code private among testers. The gate protects website content and starts an eight-hour browser session. The account flow still requires a verified Google identity on the pilot allowlist, and the background routes each require their own credential. Change only staging ingress with the owner’s approval.

Run the pilot from a signed-out browser with the approved candidate. Record two consecutive scheduler timestamps and worker checkpoints. From the controlled inbox, send a new email with subject `Simulated interview invitation | GH-<application reference>` to the dedicated mailbox. Check the original thread is different, the customer and three founders each receive one labelled alert, and both dashboards update. Compare the received PDF and the dashboard download using their SHA-256 values and a byte comparison. Revoke the Google grant, use a second currently open Irish fixture, and verify a tailored CV is prepared with sending paused. Redirect the staging discovery configuration temporarily to an unavailable public board to test one incident notification per founder while reply tracking continues. Restore the verified board after the test. Keep production and its booking check separate.

## Connect a production provider

1. Choose an Ireland vacancy provider and at least one employer or platform integration that explicitly permits this operator to submit on a candidate's behalf. Obtain production credentials and explicit permission for the connected channels. Confirm the deployment's privacy, retention and any applicable Irish licensing obligations before processing customer data in production.
2. Implement or provision the HTTPS gateway below using the approved platform APIs. Do not send customer records to a provider until the agreement covers its processing of the candidate's information. Prefer stable identifiers mapped across sources and only return active jobs with verified eligibility information.
3. Connect an email sender authorised for the GradHarbour team, configure its verified sender and reply-to, and implement idempotent email handling in the same gateway. The Apps Script sender is separate. Its version 2 protocol supports both session mail and website contact acknowledgements, with sent-thread references for founder follow-up.
4. In Sites runtime configuration set GRADHARBOUR_SERVICE_GATEWAY to the HTTPS base URL and GRADHARBOUR_SERVICE_GATEWAY_KEY to its secret. Set a separate random secret of at least 32 characters as GRADHARBOUR_SERVICE_RUN_KEY. Leave GRADHARBOUR_SUBMISSIONS_ENABLED unset or false until the controlled pilot and the owner's send approval. Enable GRADHARBOUR_AVAILABILITY_REPLIES_ENABLED separately after testing.
5. Schedule a cloud worker to POST /api/background/application-service on the deployed site with Authorization: Bearer followed by the run key. Start at a 10-minute interval. Store the key in the scheduler secret store. Use the GradHarbour production origin so email links land there. Verify the last run and pending work in Operations. The endpoint rejects missing secrets and overlapping runs. Use operations/pilot-scheduler.mjs as an independently hosted Cloudflare Worker with a */10 * * * * Cron Trigger. Give that worker GRADHARBOUR_SITE, the run key and the separate GRADHARBOUR_HEALTH_KEY. Set the same health key on Sites. An approved operations webhook can receive alert summaries with a distinct GRADHARBOUR_ALERT_SECRET. The webhook must deduplicate on idempotencyKey. An independent uptime monitor should also check GET /api/background/health periodically so a stopped scheduler is detectable. Neither service is deployed by this release.
6. Run a closed pilot with two controlled accounts and a provider sandbox before enabling real submissions. Verify credentials, consent, confirmation and file hash, reply capture, email delivery, and the pause procedure.

## Gateway requests

Every call is a bounded HTTPS POST with JSON and the gateway bearer secret. Responses are JSON. Never log CV bytes, candidate answers or tokens. The initial vacancy contract accepts up to 100 recent canonical vacancies and is intended for a bounded pilot.

| Path | Request | Response |
| --- | --- | --- |
| vacancies | country (IE) | vacancies array. Each entry supplies employerKey, requisition, company, role, location, country, HTTPS url, active, delegated, sponsors, required qualification phrases, and optional source, postedAt, industry, workMode, seniority, employmentType, programmeType, cover, currency, minimumPay, personalAction, actionReason. Return employerAcceptsEmail and email only for employer-published addresses that explicitly accept applications for that vacancy. Employer and requisition keys must be identical across boards for the same vacancy. |
| vacancy-status | employerKey, requisition | state open with the full current canonical vacancy, or state closed. An unavailable or inconclusive result must defer submission. The check is required immediately before a send. |
| submit | idempotencyKey, employerKey, requisition, jobUrl, verified applicant facts, CV filename/MIME/Base64/SHA-256, optional cover letter and coverHash | state submitted with provider confirmation and cvHash, coverHash when a cover letter was supplied, and optional evidenceUrl. Or state action with URL and exact reason, state declined, or a pending state. Recheck job availability and delegated authority before sending. |
| lookup | idempotencyKey | Same confirmed receipt, authoritative state absent, or pending. Return absent only after verifying the provider has neither received nor queued the submission. |
| outcomes | submissions with idempotencyKey and confirmation | updates with matching idempotencyKey, confirmation and verified interview, interview-rescheduled, interview-cancelled, availability, assessment, documents, offer, rejected or withdrawn status. For a known meeting, return meeting with start and end ISO timestamps, IANA timeZone, optional format, location, HTTPS link and deadline. Return a stable eventId for each update. Return an empty updates array for channels without outcome access. |
| email | idempotencyKey, to, subject, body | state accepted after the verified sender accepts the message. Retries reuse their idempotency key. |

An unknown form field, unverifiable fact, declaration, captcha or login step needs state action. A provider must never guess an answer, agree to a personal declaration, or resend an uncertain application. Use only customer-confirmed values and approved channels. The email acceptance count reflects the sender's acceptance rather than confirmed recipient delivery.

## Verify locally

Run `node server/build.mjs`, then `node server/check-application-service.mjs` with the Node version in `.nvmrc` (24), the same one the GitHub checks use. The tests use in-memory SQLite, object storage and a mock HTTP provider. They do not contact employers or real mailboxes.

## Booking and enquiry sender

Deploy the checked-in booking-mail.gs into the existing company-owned Apps Script project. Keep the existing key and five-minute trigger. For optional founder copies set GRADHARBOUR_BOOKING_RECIPIENTS to verified staff addresses, and for interview notices set GRADHARBOUR_INTERVIEW_RECIPIENTS. Existing owner or booking role grants are checked before forwarding. Confirm the three founder accounts, configure the recipient list and use self-owned recipients in the pilot. Verify one synthetic session and one synthetic contact email in a controlled inbox before communicating availability. The page itself acknowledges immediately; the email worker checks the queue about every five minutes.

## Read-only discovery before delegated submission

Retired (audit item 55, 16 Dec 2026): Apply Desk (`apply-desk/` and `server/applydesk-*.mjs`) finds jobs now. The old discovery in `server/application-jobs.mjs` reports `retired` and fetches no boards unless the optional setting `GRADHARBOUR_OLD_ENGINE` is `on`. Checking rows, replies and customer updates still run. The steps below apply only with that setting on.

Set GRADHARBOUR_GREENHOUSE_BOARDS to a JSON array of vetted public board entries with token, employer and stable employerKey. For example, the public board token intercom currently serves Ireland postings. Use the same canonical employer and vacancy identifiers across feeds to deduplicate. A configured public Greenhouse feed never grants submission or tracking access. This path prepares documents and directs the customer to the employer form. LinkedIn, Indeed and Jobs.ie show no authorised integration. LinkedIn profile URLs can be saved but do not grant platform access.

## Pilot limits and restore

The existing Sites plan and its actual production bills could not be verified. For a separately managed Cloudflare scheduler or worker, Workers Paid starts at US$5 per month. R2 Standard includes 10 GB-month on the published free tier and charges US$0.015 per additional GB-month for storage, plus operation charges where applicable. These are Cloudflare references rather than a Sites quote. Budget the domain, transactional sender, job/ATS partner and Google restricted-scope verification separately. Obtain provider quotes before setting customer volume or price.

Begin with a small pilot. Each run processes at most eight matched or checking work items and four availability replies. Feed evaluation supports up to 100 recent canonical vacancies, 100 active candidate profiles and up to five explicitly configured public boards as code ceilings. Their product is not a tested production capacity. D1 allows 50 queries per invocation on Workers Free and 1,000 on Workers Paid. Measure database usage and run duration using the actual Sites tier before onboarding more than a handful of customers. Booking mail has a 30 session and 30 contact daily enqueue cap, plus Gmail quota and a five-minute polling cadence. Use the health check and operations queue to surface capacity pressure.

The automated test restored an isolated SQLite snapshot and a copied CV store and verified the previously submitted file bytes. A production recovery drill still needs owner permission and provider facilities. Restore D1 into a fresh environment, restore the associated CV objects under the identical keys, and verify row counts, permissions, and exact file hashes before reopening the worker. D1 published Time Travel retention is seven days on Free and 30 days on Paid. An independent backup of the private object store is required for a real restore.

## Current limits

Weekly summaries go out every Monday through the gateway, Cloudflare Email Sending or the company Gmail bridge, whichever is set up first (`docs/CRM.md`). The release implements weekly summaries, verified interview and change records, downloadable calendar entries, configurable founder notices, and short prep packs. It does not create Google Calendar events or infer full schedules from Gmail free text. Recruiter responses outside a known application conversation require manual review unless the employer gateway supplies its own verified outcome. LinkedIn account linking and partner rights, the customer OAuth client, a real signed-in pilot, a verified sender, source permissions, capacity validation, and production restore remain outstanding. Case-specific refund and complaint workflows remain with founders, with starter text in Support. Keep payment inactive until agreed.
