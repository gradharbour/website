# GradHarbour application service

## Current rollout

The Ireland pilot uses GradHarbour's existing customer sign-in, D1 data and private CV bucket. Customers can configure a daily application cap of 1–20. Customers can review extracted PDF text, confirm facts and settings, then grant or withdraw permission. A replacement CV requires confirmation again. Existing website booking delivery remains in Google Apps Script, which checks its queue about every five minutes. Approved booking staff share the Website messages queue and can mark requests Replied or Closed.

Application data export is a JSON record. Original and tailored documents are available from the private CV links. Deletion immediately withdraws permission. The primary owner can complete the deletion from Operations after uncertain submissions resolve. This removes GradHarbour account rows and CV objects. External employer records and provider-held copies have their own deletion processes.

## Connect a dedicated Gmail mailbox

Enable Gmail API in a GradHarbour-owned Google Cloud project. Create a Web OAuth client, set the exact published callback to
`https://hirebridge-ireland.akshaykumardbs1.chatgpt.site/api/application-service/mailbox/callback` and add a controlled test mailbox.
Set Sites runtime secrets GRADHARBOUR_GOOGLE_CLIENT_ID, GRADHARBOUR_GOOGLE_CLIENT_SECRET and GRADHARBOUR_JOB_MAILBOX_KEY
(the last is a stable random encryption secret of at least 32 characters). Complete Google's consent and verification requirements before letting customers connect.
The site requests gmail.send and gmail.readonly. It reads only tracked application threads or searches Sent for an exact message ID when delivery is uncertain.
Refresh tokens are encrypted at rest and removed from the local grant on disconnect. Employer-sent Gmail updates need a tracked thread, the employer-listed recipient
and a matching DMARC pass. Uncertain replies appear in Operations. The Gmail path does not infer a meeting time, send calendar invitations or reply with availability.
Application email delivery and employer confirmation are separate recorded states.

## Connect a production provider

1. Choose an Ireland vacancy provider and at least one employer or platform integration that explicitly permits this operator to submit on a candidate's behalf. Obtain production credentials and explicit permission for the connected channels. Confirm the deployment's privacy, retention and any applicable Irish licensing obligations before processing customer data in production.
2. Implement or provision the HTTPS gateway below using the approved platform APIs. Do not send customer records to a provider until the agreement covers its processing of the candidate's information. Prefer stable identifiers mapped across sources and only return active jobs with verified eligibility information.
3. Connect an email sender authorised for the GradHarbour team, configure its verified sender and reply-to, and implement idempotent email handling in the same gateway. The Apps Script sender is separate. Its version 2 protocol supports both session mail and website contact acknowledgements, with sent-thread references for founder follow-up.
4. In Sites runtime configuration set GRADHARBOUR_SERVICE_GATEWAY to the HTTPS base URL and GRADHARBOUR_SERVICE_GATEWAY_KEY to its secret. Set a separate random secret of at least 32 characters as GRADHARBOUR_SERVICE_RUN_KEY, then redeploy.
5. Schedule a cloud worker to POST /api/background/application-service on the deployed site with Authorization: Bearer followed by the run key. Start at a 10-minute interval. Store the key in the scheduler secret store. Use the GradHarbour production origin so email links land there. Verify the last run and pending work in Operations. The endpoint rejects missing secrets and overlapping runs.
6. Run a closed pilot with two controlled accounts and a provider sandbox before enabling real submissions. Verify credentials, consent, confirmation and file hash, reply capture, email delivery, and the pause procedure.

## Gateway requests

Every call is a bounded HTTPS POST with JSON and the gateway bearer secret. Responses are JSON. Never log CV bytes, candidate answers or tokens. The initial vacancy contract accepts up to 100 recent canonical vacancies and is intended for a bounded pilot.

| Path | Request | Response |
| --- | --- | --- |
| vacancies | country (IE) | vacancies array. Each entry supplies employerKey, requisition, company, role, location, country, HTTPS url, active, delegated, sponsors, required qualification phrases, and optional source, postedAt, industry, workMode, seniority, employmentType, programmeType, cover, currency, minimumPay, personalAction, actionReason. Return employerAcceptsEmail and email only for employer-published addresses that explicitly accept applications for that vacancy. Employer and requisition keys must be identical across boards for the same vacancy. |
| submit | idempotencyKey, employerKey, requisition, jobUrl, verified applicant facts, CV filename/MIME/Base64/SHA-256, optional cover letter | state submitted with provider confirmation and cvHash, optionally evidenceUrl. Or state action with URL and exact reason, state declined, or a pending state. Recheck job availability and delegated authority before sending. |
| lookup | idempotencyKey | Same confirmed receipt, authoritative state absent, or pending. Return absent only after verifying the provider has neither received nor queued the submission. |
| outcomes | submissions with idempotencyKey and confirmation | updates with matching idempotencyKey, confirmation and verified interview, offer, rejected or withdrawn status. Return an empty updates array for channels without outcome access. |
| email | idempotencyKey, to, subject, body | state accepted after the verified sender accepts the message. Retries reuse their idempotency key. |

An unknown form field, unverifiable fact, declaration, captcha or login step needs state action. A provider must never guess an answer, agree to a personal declaration, or resend an uncertain application. Use only customer-confirmed values and approved channels. The email acceptance count reflects the sender's acceptance rather than confirmed recipient delivery.

## Verify locally

Run `node server/build.mjs`, then `node server/check-application-service.mjs` with Node 22. The tests use in-memory SQLite, object storage and a mock HTTP provider. They do not contact employers or real mailboxes.

## Booking and enquiry sender

Deploy the checked-in booking-mail.gs into the existing company-owned Apps Script project. Keep the existing key and five-minute trigger. Verify one synthetic session and one synthetic contact email in a controlled inbox before communicating availability. The page itself acknowledges immediately; the email worker checks the queue about every five minutes.

## Current limits

The release implements weekly summaries, invitations based on verified signals, and textual interview prep. LinkedIn profile URLs are saved, but LinkedIn account linking, calendar invites, automatic availability replies, and automatic complaint/refund handling require separate provider or workflow work. Unrecognised support messages remain in the existing staff inbox. Source statistics show providers that supplied saved vacancies; the operator needs to verify per-source data and submission rights before activating the worker.
