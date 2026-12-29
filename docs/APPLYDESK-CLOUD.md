# ApplyJet cloud browser (Task 20)

Apply from a hosted browser, so no team PC is needed, and approve from a phone. Code: `server/applydesk-cloud.mjs`; checks: `server/check-applydesk-cloud.mjs`; migration `0034_applydesk_cloud.sql`.

## What happens

1. A role in Ready to apply (company portal) gets a cloud session: a fresh browser context, the job link opened, ordinary fields filled from the customer's details checklist, the tailored CV uploaded. No password is ever typed into a company portal and Submit is never pressed by software. An emailed code is typed only when an owner turned that on (below).
2. A sign-in, new account, one-time code or CAPTCHA on the page pauses the session. The role moves to Needs a person with the reason; the owner (or the team member who took it) gets a staff task, an email and a WhatsApp message to the owner's own number: `Needs you: <customer> – <company>: <reason>. Open: <link>`. The alert never holds a code or password.
3. The link opens the Apply queue item. The person signs in (password from the vault reveal), enters the code or solves the CAPTCHA in the live view themselves, then taps **Done, continue**. Software never solves, skips or outsources a CAPTCHA.
4. When the form is complete the session stops on the review page and sends `Ready to submit: <customer> – <company>`. Only **Approve and submit** by the named person holding the role (or an owner) presses Submit; the approval is audited with their email. The confirmation screenshot is kept as proof (file store `applydesk-proof/<customer>/<role>…`), the role is marked Applied. The note on the application says only that the screenshot was saved: the customer reads it, so who approved and where the file is stay in the session row (`approved_by`, `proof_key`) and the activity log. A form filled before the CV was replaced is refused, because it still holds the old CV: close the session and start again.
5. Sessions close and are wiped after each role, after 15 minutes idle while software has them, and after 2 hours idle while a person has them (paused, manual or review; 5-minute tick). LinkedIn Easy Apply, Indeed Apply and Glassdoor (the `job-board` route, decided on the server from the role's link: any `linkedin.com`, `indeed` or `glassdoor` host, including country domains such as `glassdoor.ie`): the session opens the page and pauses with reason `sign-in`. The person reveals the customer's password with the audited vault reveal (no consent record is needed since 15 Dec 2026; the founder decided) and signs in inside the live view, then taps Done, continue; software never types a password. The person does every click and sends it by hand.

Routes (any team role may call; the handler allows the holder of the take, an owner, and for view/close an admin): `POST /api/staff/apply-queue/:matchId/cloud/start|continue|approve|close`, `GET …/cloud`.

## Connections (the customer's job accounts)

The customer's window has the **Job accounts** under Account (`server/applydesk-connections.mjs`, migration `0036_applydesk_connections.sql`). It lists, in this order: the job email (Gmail, from the job mailbox), LinkedIn, Indeed, Glassdoor, IrishJobs, Jobs.ie, then any other portal. Each row shows the login email, the status (Ready, Needs attention, Not set up), when it was last used (the latest take of one of the customer's roles, a cloud session, or a reveal), and who last revealed the password and when.

- **Add**, later **Change**, saves a login email and a password. The password is write-only: no list, log, audit row, email or WhatsApp message ever holds it.
- **Show password** is the audited vault reveal: an owner, an admin, or the team member holding one of the customer's roles.
- **Something is wrong** takes a reason (up to 200 characters). **It works again**, or a new password, marks the row Ready.
- **Remove** deletes the row (asks first; audited).
- **Link for the customer** makes a link the customer opens to type the login themselves: it works once, ends after 48 hours, and only a hash of its token is stored. The link is shown once. Making a new link for the same site cancels the old one; **Cancel link** cancels it by hand. The public page `/collect-login` is `no-store`, `noindex` and rate-limited (10 tries per 15 minutes per address). The login goes straight into the vault and the row shows "Received from the customer".

Routes: `GET /api/staff/candidates/:id/connections`, `POST /api/staff/candidates/:id/collect-links` `{site, host?}`, `DELETE /api/staff/candidates/:id/collect-links/:linkId`, `POST /api/staff/candidates/:id/portal-accounts/:accountId/attention` `{needsAttention, reason}` (all `ops`); public `POST /api/collect-login/check` and `POST /api/collect-login` `{token, loginEmail, password}`; agents `GET /api/agent/people/:id/connections`.

The customer dashboard has no list of these accounts (23 Dec 2026): the team connects and runs them, and nothing there asks the customer to do anything.

## Switching it on (owner only, nothing is on by default)

- ApplyJet settings: `cloudLive` (default off) and `ownerWhatsapp` (the owner's own number; alerts go there). Without WhatsApp connected only the email and task go.
- A browser provider must be connected: an object at `env.APPLYDESK_BROWSER` with `open({contextId, url, idleMs}) → {sessionId}` (idleMs is the provider's own limit for a session nobody types in: 2 hours), `look(sessionId) → {text, flags, atReview}` (flags: `captcha`, `password-field`, `code-field`), `fill(sessionId, {fields, cv, letter, coverLetter, bank, given}) → {typed, unanswered}` (given: what teammates answered; unanswered: `{key, question, kind, options, keep}` for each open question), `code(sessionId, code)` (optional), `liveView(sessionId) → url`, `submit(sessionId) → {screenshot}`, `close(sessionId)` (must wipe the context). The adapter for Cloudflare Browser Run is `server/applydesk-browser.mjs` (added 15 Dec 2026). It is used whenever the `BROWSER` binding in `wrangler.jsonc` is present. Without the binding, start answers 503 "The cloud browser is not connected yet." Check: `server/check-applydesk-browser.mjs` drives a real local Chrome against test forms. The adapter clears cookie banners on its own (reject first; accept or close only inside a cookie/consent box; never Submit or any other button) and, when an employer page opened with `?gh_jid=` has no form but embeds a Greenhouse board, opens the board's own job page. Only a visible CAPTCHA pauses a role; Google's invisible reCAPTCHA badge is ignored, and software never solves a CAPTCHA.

## Missing details and emailed codes (28 Dec 2026, step 3 of [AUTO-APPLY.md](AUTO-APPLY.md))

**What no saved answer says is asked once.** `applydeskFormPlan` gives an answer or an ask for every required question. The asks are kept in `form_questions` (migration `0068`). **The AI answers first** (`server/form-ai.mjs`): a computer of the team that is on gets an order `answers`, and what the facts prove is filled in without anybody. Only what is left is a card, and a teammate answers it with a tap (`dist/staff-questions.js`). Then the page goes on with that form by itself: `continue` while the browser is open, `start` when it has closed.

- An answer is used for the customer's later forms too, unless the teammate unticks it. "Why us?", consent and everything that names the employer are for that form only. The remembered answers stand in the customer's window: Details > Answers for forms, to change or remove.
- A number of somebody's papers (PPS, passport, bank, date of birth) is never asked and never kept: no application needs it. An optional box stays empty. When a form insists on it, or on another file, the role goes to **Needs a person** and the note names the box (`byHand`).
- "I agree" and privacy boxes: a named teammate taps "Tick it for this form". It is never used again.
- Who sees them: owners and admins; somebody with the access Applications only for the roles that are theirs. They answer, and an owner or admin starts the cloud browser. Agents are refused.
- The AI never gets a question about consent, health, disability, convictions, relatives or papers (`FORM_AI_NEVER`). Its answers are for that form only, `answered_by` is `AI`, and the Apply queue shows them with the facts they come from. No computer on: a teammate is asked at once. Not taken within 6 minutes, or not finished within 15: the 5-minute job asks a teammate.
- The log says which questions were answered and by whom, never the answers.

**Emailed codes** (`cloudCodes` in the ApplyJet settings, owners only, **off**): when it is on and the page asks for a code, the site looks in the customer's connected job mailbox for a few seconds, types the code and presses the button beside it. Once for each session, then a person does it. Only on the employer's own site or a known application system, never on a job board, and only a code that came after the session began, from that site, with a passed sender check (DMARC). The code is not kept, not logged and given to no AI. Off: a person types it, as before.

The switch is `cloudCodes` in `PUT /api/staff/applydesk/settings`, beside `cloudLive`. Operations > Control > Defaults says how both stand.

**The eleven practice forms** (`server/practice-forms/`, `node server/check-practice-forms.mjs`, about 40 seconds): made-up employers with the shapes that real forms have. The whole way runs in a real Chrome with a made-up mailbox. It fails when something is asked that the saved details say, when something is asked twice, when a hidden box is filled, or when anything is sent.

Final approval rechecks both `cloudLive` and `GRADHARBOUR_SUBMISSIONS_ENABLED`. If either is off or missing, approval returns 409 without submitting. Keep real submissions disabled. The live view and the phone controls are in the Apply queue (issue #63): see "Apply queue" in `docs/OPERATIONS.md`.

## Provider and cost (checked 15 Dec 2026 on Cloudflare's docs)

Cloudflare Browser Run, on the same account. A person steps in through its Live View, in tab mode. The link comes from `Cloudflare.getLiveView`, is valid for 30 minutes and is never stored.

- **Workers Free:** 10 browser minutes a day and 3 browsers at once. Enough for testing, roughly 3 applications a day.
- **Workers Paid ($5 a month):** 10 browser hours a month included, then $0.09 an hour. That is about $0.005 per application.

Browser minutes (audit item 87): the site counts each cloud session from its start to its close, per Irish day. The day's allowance is `APPLYDESK_BROWSER_MINUTES` (an optional setting, 1 to 1440; default 10, the Workers Free allowance; set it higher on Workers Paid). No session starts with less than 3 minutes left ("Today's cloud browser minutes are nearly used up..."). Once less than 1 minute is left, the 5-minute tick closes and wipes the open sessions (never a submit in progress), two a tick, and their ready roles wait in Needs a person.

A browser closes after 20 minutes with no connection. That is Browser Run's longest keep-alive, so the 2-hour hold for a person is capped at 20 minutes. If a live view is left unused that long, start the role again.

What the adapter does:
- It fills only ordinary empty text fields (name, email, phone, LinkedIn, city, current job, notice, expected pay) and attaches the tailored CV (up to 700 KB). Founder rule (15 Dec 2026): the Word (.docx) copy is preferred. When the CV version has one (`docx_key`, migration `0035`, sent by an agent with `POST /api/agent/cv/:id/docx`) of up to 700 KB, the form gets that file with its own name and type (`application/vnd.openxmlformats-officedocument.wordprocessingml.document`); otherwise the PDF goes, exactly as before.
- Form questions (audit item 45, `server/applydesk-forms.mjs`): dropdowns, lists that open on a click, rows of buttons, radio buttons, check boxes, dates, numbers and text boxes are answered from the customer's saved answers only (right to work in that country, sponsorship, relocation, driving licence, notice period, highest education, visa or permit, "prefer not to say" for diversity questions, "company website" for how they heard). A required question those answers do not cover, a required consent box, another file or a search box with options is never guessed: the session pauses as `unreadable`, the role goes to Needs a person, and the questions stand as a card at the top of the Apply queue and of My work (next part).
- Multi-step forms: when the page has no final submit, the browser presses a button labelled exactly Next, Next step, Continue, Save and continue, Proceed or Next page (never on a page with a password or code box), and answers the next page the same way, for up to 6 pages. A Next that does not move the page on is pressed once only.
- What the browser typed, picked or ticked in each field is kept in `applydesk_form_entries` for the audit trail (field label, kind, value up to 500 characters, page number). Never a password, a code or anything from a secret field. It is in the customer's data export and is deleted with the account.
- It never types into a password box, never ticks a consent box that nobody of the team ticked for this form, and presses no button except Apply on an advert with no form of its own (never to a job board), Next on a multi-step form, the button beside an emailed code, and the final submit inside "Approve and submit".
- The tailored CV's cover letter (when the run wrote one) goes only into an empty text box labelled cover letter or motivation (audit item 42), or as a Word file where the form asks for a file.
- Applied needs a confirmation the browser saw (audit item 43): thank-you or "application received" words that were not there before Submit, a new address that names a confirmation (`confirm`, `thank`, `success`, `submitted`, `complete`, `applied`), or the form gone with no field errors. A page that only changed is not proof. Without a confirmation the session fails (`submit unconfirmed`), the screenshot is kept as `...-unconfirmed.png`, the role moves to Needs a person and nothing is recorded as Applied.
- An employer page that embeds a Greenhouse, Lever, Ashby or similar form is opened at the form itself.
