# GradHarbour project context

Akshay and Deepak are equal owners of this project. The existing release and approval rules are in [AGENTS.md](AGENTS.md). Project ownership does not confer an application role or authorize publication.

## Product and data flow

- Public pages in `dist/` cover the services, for job seekers in every country, fit checks, CV checks, enquiries and calls. The browser sends forms to the Worker. Follow [FUNNEL](docs/FUNNEL.md), [BOOKINGS](docs/BOOKINGS.md) and [CV-CHECKER](docs/CV-CHECKER.md).
- `/dashboard` is the customer's view of profile and setup, services, CVs, role decisions, applications, messages and progress. Server handlers resolve the signed-in customer. Paid access and eligibility are separate from sign-in. The customer approves no role and no CV.
- `/staff` is Operations, including the founders' dashboard. It covers contacts, bookings, tasks, workflow and knowledge, customer files, service access, team settings, activity, WhatsApp and the Apply queue. See [OPERATIONS](docs/OPERATIONS.md) and [CRM](docs/CRM.md). The UI uses capabilities to show controls. The Worker checks them independently.
- `server/build.mjs` combines the source modules and site into the generated Worker under `dist/server/`. Edit the sources. The Worker serves HTTP, scheduled work and inbound support mail. D1 migrations in `drizzle/` define identity, CRM, candidates, matches, services, consent, queue, audit and session data. R2 holds files including CVs and cloud confirmation evidence. See [HOSTING](docs/HOSTING.md) and [DATA-STORAGE](docs/DATA-STORAGE.md).
- ApplyJet (`applyjet/`) prepares job matches and tailored documents. It syncs per customer. A role moves from decision to preparation, a timed team take, human help if needed, proof, and application or closure. Replies and digests use recorded activity. Compare [APPLICATION-SERVICE](docs/APPLICATION-SERVICE.md), [AGENT-LINK](docs/AGENT-LINK.md) and [cloud design](docs/APPLYDESK-CLOUD.md). The existing service engine and Apply Desk have distinct execution paths. Neither should deliver real applications in development.
- Integrations include Google sign-in, a separate Gmail mailbox authorization, Resend and fallback mail, Calendar/Meet booking flows, Meta WhatsApp, Cloudflare Email Routing and optional automation services. Availability depends on bindings and settings. This checkout does not provision them.

## Sign-in and authorization

1. `server/worker.mjs` applies request and origin checks and dispatches account routes. In direct mode (`GRADHARBOUR_ACCOUNT_SIGN_IN` set to `google`), `server/account-auth.mjs` checks the configured HTTPS origin and client settings. Other hosts can use the existing getUser path. See [SECURITY](docs/SECURITY.md).
2. Google starts at `/auth/sign-in`. A ten-minute attempt binds the state cookie to a D1 state hash, verifier, nonce and allowed destination. The Worker exchanges the callback code at `/auth/google/callback` using PKCE and server credentials. It verifies the signed ID token against Google keys, issuer, audience, time, nonce and verified authoritative email. The Google subject is hashed for identity. Google tokens are not the site's session.
3. Customers can use `/auth/email/sign-in`. In `server/account-email.mjs`, creation and reset use a browser-bound six-digit code, a ten-minute expiry and five tries. D1 holds a token hash, keyed code digest and pending password hash. The code is consumed once. Passwords use a random salt, PBKDF2-SHA256 (20,000 rounds at this revision) and an HMAC under a separate server secret. Five wrong passwords trigger a 15-minute pause. Completing password setup ends previous account sessions. Team members use Google.
4. Both methods call `accountOpenSession`. The browser gets a random 32-byte token in `__Host-gh_session` with Secure, HttpOnly, SameSite=Lax and Path=/. D1 stores a SHA-256 hash in `account_sessions` for 12 hours. `accountUser` checks the hash, expiry and pilot access. `canonicalUser` resolves the customer record. Staff routes check `operationsRole` and `roleCan`. Sign-out at `/api/auth/sign-out` removes the session and clears cookies and cache.
5. Agent calls under `/api/agent/` use a revocable bearer key verified by hash in `server/agents.mjs`, with candidate ID and email checks, per-step leases and idempotent record keys. Keep agent keys and all host secrets outside Git. WhatsApp webhooks use their own signature checks.

## Credentials that have to be recovered

Mailbox refresh tokens in `server/job-mailbox.mjs` and employer portal passwords in `server/applydesk-vault.mjs` use AES-GCM with record-specific authenticated data. The vault lists metadata and audits reveals. Owners, eligible admins and eligible team members holding a live customer take may reveal under current code. Resolve the narrower wording of #55 before changing permissions. Portal log-in codes are read from the customer's connected job mailbox by `server/applydesk-autopilot.mjs` when the team member who holds the role asks for one. They are stored nowhere, a customer is never asked for one, and they should never appear in notes.

## Recovery limits

The source of record is GitHub. Prior ChatGPT project conversations, private decisions, live configuration and customer records were not imported. The storage map explains that client-specific working files such as base resumes and job briefs cannot all be regenerated from website data. Never copy those into this repository or a chat.
