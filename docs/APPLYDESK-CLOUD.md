# Apply Desk cloud browser (Task 20)

Apply from a hosted browser, so no team PC is needed, and approve from a phone. Code: `server/applydesk-cloud.mjs`; checks: `server/check-applydesk-cloud.mjs`; migration `0034_applydesk_cloud.sql`.

## What happens

1. A role in Ready to apply (company portal) gets a cloud session: a fresh browser context, the job link opened, ordinary fields filled from the customer's details checklist, the tailored CV uploaded. No password or code is ever typed into a company portal and Submit is never pressed by software.
2. A sign-in, new account, one-time code or CAPTCHA on the page pauses the session. The role moves to Needs a person with the reason; the owner (or the team member who took it) gets a staff task, an email and a WhatsApp message to the owner's own number: `Needs you: <customer> – <company>: <reason>. Open: <link>`. The alert never holds a code or password.
3. The link opens the Apply queue item. The person signs in (password from the vault reveal), enters the code or solves the CAPTCHA in the live view themselves, then taps **Done, continue**. Software never solves, skips or outsources a CAPTCHA.
4. When the form is complete the session stops on the review page and sends `Ready to submit: <customer> – <company>`. Only **Approve and submit** by the named person holding the role (or an owner) presses Submit; the approval is audited with their email. The confirmation screenshot is kept as proof (file store `applydesk-proof/<customer>/<role>…`), the role is marked Applied.
5. Sessions close and are wiped after each role, after 15 minutes idle while software has them, and after 2 hours idle while a person has them (paused, manual or review; 5-minute tick). LinkedIn Easy Apply and Indeed Apply (the `job-board` route, decided on the server from the role's link: any `linkedin.com` or `indeed` host): the session opens the page and pauses with reason `sign-in`. The person reveals the customer's password with the audited vault reveal (needs the account-access consent) and signs in inside the live view, then taps Done, continue; software never types a password. The person does every click and sends it by hand.

Routes (any team role may call; the handler allows the holder of the take, an owner, and for view/close an admin): `POST /api/staff/apply-queue/:matchId/cloud/start|continue|approve|close`, `GET …/cloud`.

## Switching it on (owner only, nothing is on by default)

- Apply Desk settings: `cloudLive` (default off) and `ownerWhatsapp` (the owner's own number; alerts go there). Without WhatsApp connected only the email and task go.
- A browser provider must be connected: an object at `env.APPLYDESK_BROWSER` with `open({contextId, url, idleMs}) → {sessionId}` (idleMs is the provider's own limit for a session nobody types in: 2 hours), `look(sessionId) → {text, flags, atReview}` (flags: `captcha`, `password-field`, `code-field`), `fill(sessionId, {fields, cv, coverLetter})`, `liveView(sessionId) → url`, `submit(sessionId) → {screenshot}`, `close(sessionId)` (must wipe the context). The adapter for Cloudflare Browser Run is `server/applydesk-browser.mjs` (added 15 Dec 2026). It is used whenever the `BROWSER` binding in `wrangler.jsonc` is present. Without the binding, start answers 503 "The cloud browser is not connected yet." Check: `server/check-applydesk-browser.mjs` drives a real local Chrome against test forms. The adapter clears cookie banners on its own (reject first; accept or close only inside a cookie/consent box; never Submit or any other button) and, when an employer page opened with `?gh_jid=` has no form but embeds a Greenhouse board, opens the board's own job page. Only a visible CAPTCHA pauses a role; Google's invisible reCAPTCHA badge is ignored, and software never solves a CAPTCHA.

Final approval rechecks both `cloudLive` and `GRADHARBOUR_SUBMISSIONS_ENABLED`. If either is off or missing, approval returns 409 without submitting. Keep real submissions disabled. The queue's live-view and phone controls (issue #63) are built on the branch: see "Apply queue" in `docs/OPERATIONS.md`.

## Provider and cost (checked 15 Dec 2026 on Cloudflare's docs)

Cloudflare Browser Run, on the same account. A person steps in through its Live View, in tab mode. The link comes from `Cloudflare.getLiveView`, is valid for 30 minutes and is never stored.

- **Workers Free:** 10 browser minutes a day and 3 browsers at once. Enough for testing, roughly 3 applications a day.
- **Workers Paid ($5 a month):** 10 browser hours a month included, then $0.09 an hour. That is about $0.005 per application.

A browser closes after 20 minutes with no connection. That is Browser Run's longest keep-alive, so the 2-hour hold for a person is capped at 20 minutes. If a live view is left unused that long, start the role again.

What the adapter does:
- It fills only ordinary empty text fields (name, email, phone, LinkedIn, city, current job, notice, expected pay) and attaches the tailored CV (up to 700 KB). Founder rule (15 Dec 2026): the Word (.docx) copy is preferred. When the CV version has one (`docx_key`, migration `0035`, sent by an agent with `POST /api/agent/cv/:id/docx`) of up to 700 KB, the form gets that file with its own name and type (`application/vnd.openxmlformats-officedocument.wordprocessingml.document`); otherwise the PDF goes, exactly as before.
- It never types into a password or code box, never ticks a consent box, and never presses a button except the final submit inside "Approve and submit".
- An employer page that embeds a Greenhouse, Lever, Ashby or similar form is opened at the form itself.
