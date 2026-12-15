# Apply Desk cloud browser (Task 20)

Apply from a hosted browser, so no team PC is needed, and approve from a phone. Code: `server/applydesk-cloud.mjs`; checks: `server/check-applydesk-cloud.mjs`; migration `0034_applydesk_cloud.sql`.

## What happens

1. A role in Ready to apply (company portal) gets a cloud session: a fresh browser context, the job link opened, ordinary fields filled from the customer's details checklist, the tailored CV uploaded. No password or code is ever typed into a company portal and Submit is never pressed by software.
2. A sign-in, new account, one-time code or CAPTCHA on the page pauses the session. The role moves to Needs a person with the reason; the owner (or the team member who took it) gets a staff task, an email and a WhatsApp message to the owner's own number: `Needs you: <customer> – <company>: <reason>. Open: <link>`. The alert never holds a code or password.
3. The link opens the Apply queue item. The person signs in (password from the vault reveal), enters the code or solves the CAPTCHA in the live view themselves, then taps **Done, continue**. Software never solves, skips or outsources a CAPTCHA.
4. When the form is complete the session stops on the review page and sends `Ready to submit: <customer> – <company>`. Only **Approve and submit** by the named person holding the role (or an owner) presses Submit; the approval is audited with their email. The confirmation screenshot is kept as proof (file store `applydesk-proof/<customer>/<role>…`), the role is marked Applied.
5. Sessions close and are wiped after each role, after 15 minutes idle while software has them, and after 2 hours idle while a person has them (paused, manual or review; 5-minute tick). LinkedIn Easy Apply, Indeed Apply and Glassdoor (the `job-board` route, decided on the server from the role's link: any `linkedin.com`, `indeed` or `glassdoor` host, including country domains such as `glassdoor.ie`): the session opens the page and pauses with reason `sign-in`. The person reveals the customer's password with the audited vault reveal (no consent record is needed since 15 Dec 2026; the founder decided) and signs in inside the live view, then taps Done, continue; software never types a password. The person does every click and sends it by hand.

Routes (any team role may call; the handler allows the holder of the take, an owner, and for view/close an admin): `POST /api/staff/apply-queue/:matchId/cloud/start|continue|approve|close`, `GET …/cloud`.

## Connections (the customer's job accounts)

The customer file has a **Connections** section (`server/applydesk-connections.mjs`, migration `0035_applydesk_connections.sql`). It lists, in this order: the job email (Gmail, from the job mailbox), LinkedIn, Indeed, Glassdoor, IrishJobs, Jobs.ie, then any other portal. Each row shows the login email, the status (Connected, Needs attention, Not set up), when it was last used (the latest take of one of the customer's roles, a cloud session, or a reveal), and who last revealed the password and when.

- **Add / Update** saves a login email and a password. The password is write-only: no list, log, audit row, email or WhatsApp message ever holds it.
- **Reveal** is the audited vault reveal: an owner, an admin, or the team member holding one of the customer's roles.
- **Mark needs attention** takes a reason (up to 200 characters). Saving a new password marks the row Connected again.
- **Remove** deletes the row (asks first; audited).
- **Collect link** makes a link the customer opens to type the login themselves: it works once, ends after 48 hours, and only a hash of its token is stored. The link is shown once. Making a new link for the same site cancels the old one; **Cancel link** cancels it by hand. The public page `/collect-login` is `no-store`, `noindex` and rate-limited (10 tries per 15 minutes per address). The login goes straight into the vault and the row shows "Received from the customer".

Routes: `GET /api/staff/candidates/:id/connections`, `POST /api/staff/candidates/:id/collect-links` `{site, host?}`, `DELETE /api/staff/candidates/:id/collect-links/:linkId`, `POST /api/staff/candidates/:id/portal-accounts/:accountId/attention` `{needsAttention, reason}` (all `ops`); public `POST /api/collect-login/check` and `POST /api/collect-login` `{token, loginEmail, password}`; customer `GET /api/me/job-accounts` (site, label and Connected or Not set up only); agents `GET /api/agent/people/:id/connections`.

The customer dashboard shows a read-only **Your job accounts** list: each site, Connected or Not set up. No emails and no passwords.

## Switching it on (owner only, nothing is on by default)

- Apply Desk settings: `cloudLive` (default off) and `ownerWhatsapp` (the owner's own number; alerts go there). Without WhatsApp connected only the email and task go.
- A browser provider must be connected: an object at `env.APPLYDESK_BROWSER` with `open({contextId, url, idleMs}) → {sessionId}` (idleMs is the provider's own limit for a session nobody types in: 2 hours), `look(sessionId) → {text, flags, atReview}` (flags: `captcha`, `password-field`, `code-field`), `fill(sessionId, {fields, cv, coverLetter})`, `liveView(sessionId) → url`, `submit(sessionId) → {screenshot}`, `close(sessionId)` (must wipe the context). **No provider adapter ships yet**: until one is written and connected, start answers 503 "The cloud browser is not connected yet."

Final approval rechecks both `cloudLive` and `GRADHARBOUR_SUBMISSIONS_ENABLED`. If either is off or missing, approval returns 409 without submitting. Keep real submissions disabled. The queue's live-view and phone controls (issue #63) are built on the branch: see "Apply queue" in `docs/OPERATIONS.md`.

## Provider choice and cost (to confirm with Deepak before any paid plan)

Cloudflare Browser Rendering is the first choice (same account); it must offer a live view where a person can click and type inside the session. Otherwise a hosted browser with a shareable live view (for example Browserbase). I could not check either provider's current live-view support or monthly price from this build; verify both on the provider's pricing page, quote the monthly cost to Deepak, and only then switch on a paid plan. The cost scales with browser minutes: a session is open from start until the role is submitted, closed or 15 minutes idle.
