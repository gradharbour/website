# Apply Desk testing guide (for Akshay's Claude)

Read this before starting any testing issue (#53 to #59). It tells you how to run the site on your own
computer, how to sign in as owner, staff or customer without Google, what each issue covers, which code
and checks belong to it, and how to report.

Branch: `apply-desk-autopilot-design`. Never test on the live site (gradharbour.com): these features are not
released, and the live site has real customers.

## 1. One-time setup

```bash
git fetch && git checkout apply-desk-autopilot-design && git pull
node --version          # must be 24 (see .nvmrc)
node server/build.mjs   # bundles server/*.mjs into dist/server/index.js
sh scripts/run-checks.sh .              # every line must say PASS
python -m pytest -q apply-desk/tests    # all must pass
```

If any check fails before you change anything, that is your first bug report.

## 2. Run the site locally with test sign-in

The live site signs people in with Google. Locally you skip Google: create a file `.dev.vars` in the repo root
(it is git-ignored, never commit it) with exactly:

```
GRADHARBOUR_ACCOUNT_SIGN_IN=headers
GRADHARBOUR_OWNER_EMAIL=owner@example.com
GRADHARBOUR_ACCOUNT_ORIGIN=http://localhost:8787
```

Then:

```bash
npx wrangler d1 migrations apply gradharbour --local   # local database only; never add --remote
npx wrangler dev --local --port 8787
```

With `GRADHARBOUR_ACCOUNT_SIGN_IN=headers`, the server reads who you are from two request headers:

| Header | Example |
|---|---|
| `oai-authenticated-user-id` | `owner` |
| `oai-authenticated-user-email` | `owner@example.com` |

Every POST/PUT/DELETE also needs `origin: http://localhost:8787`.

Example (checked on 13 Dec 2026: the owner gets 200, a request with no headers gets 401, a customer gets 403 on staff routes):

```bash
O='-H origin:http://localhost:8787 -H oai-authenticated-user-id:owner -H oai-authenticated-user-email:owner@example.com'
C='-H origin:http://localhost:8787 -H oai-authenticated-user-id:cust1 -H oai-authenticated-user-email:cust1@example.com'
curl -s -X POST $O http://localhost:8787/api/account              # register the owner
curl -s -X POST $C http://localhost:8787/api/account              # register a test customer
curl -s $O http://localhost:8787/api/staff/apply-queue            # owner: 200 + counts
curl -s $C http://localhost:8787/api/me/details-checklist         # customer: own checklist
curl -s -o /dev/null -w "%{http_code}\n" $C http://localhost:8787/api/staff/apply-queue   # must be 403
```

Add a staff member (as owner):

```bash
curl -s -X PUT $O -H 'content-type: application/json' \
  -d '{"email":"staff1@example.com","role":"admin","enabled":true}' http://localhost:8787/api/staff/access
```

Roles: owner (from `.dev.vars`), `admin` staff, `bookings` staff, customer (anyone else who registers).

**To see pages in a browser:** add the same two headers with a header extension (for example ModHeader in Chrome),
open http://localhost:8787/staff.html for Operations, and switch the header values to change person.

**Fastest way to learn the API:** each feature has a check script that drives the real server with these headers.
Read it, copy its calls, then try inputs it does not try.

Use made-up people only (`@example.com`). Never real customer data, real CVs or real passwords.

## 3. What to test, per issue

For each issue: run its check script, read the code listed, then try to break it with curl or the browser:
wrong or missing inputs, the wrong person (customer vs staff vs owner, customer A vs customer B), two staff
at the same time, and the mobile size in the browser.

| Issue | Plan task | Code | Check script |
|---|---|---|---|
| #53 Answers + details checklist | 16 | `server/application-service.mjs` (`serviceProfile`), `server/details-checklist.mjs`, `dist/application-service.js` | `node server/check-application-answers.mjs`, `node server/check-customer-setup.mjs`, `python -m pytest -q apply-desk/tests/test_answers.py` |
| #54 Eligibility gate | 17 | `server/applydesk-autopilot.mjs`, `server/staff.mjs` | `node server/check-applydesk-autopilot.mjs` |
| #55 Portal vault + email codes | 13, 14 | `server/applydesk-vault.mjs`, `server/applydesk-autopilot.mjs`, `server/job-messages.mjs` | `node server/check-applydesk-vault.mjs`, `node server/check-applydesk-autopilot.mjs` |
| #56 Apply Desk button, panel, Apply queue | 7, 8 | `dist/staff-customers.js`, `dist/staff-apply-queue.js`, `dist/staff.html`, `server/customer-services.mjs` | `node server/check-applydesk-autopilot.mjs` + browser at /staff.html |
| #57 Apply pack, proof, no duplicates | 18 | `server/applydesk-autopilot.mjs` | `node server/check-applydesk-autopilot.mjs` |
| #58 Health, digests, honest numbers | 19 | `server/applydesk-autopilot.mjs` (digests, health), `server/application-jobs.mjs` | `node server/check-applydesk-autopilot.mjs`, `node server/check-customer-tracking.mjs` |
| #59 Cloud apply + phone approval | 20 | `server/applydesk-cloud.mjs`, `docs/APPLYDESK-CLOUD.md` | `node server/check-applydesk-cloud.mjs` |

Each issue's text lists exactly what must be true ("Check: ..."). The plan,
`docs/superpowers/plans/2026-12-13-apply-desk-autopilot.md`, has the full rules for each task under
`### Task N`. The spec, `docs/superpowers/specs/2026-12-13-apply-desk-autopilot-design.md`, says why.

Main API routes (all under http://localhost:8787):

- Staff: `/api/staff/apply-queue`, `/api/staff/apply-queue/<matchId>/...`, `/api/staff/candidates/<id>/autopilot`,
  `/api/staff/candidates/<id>/portal-accounts`, `/api/staff/candidates/<id>/details-checklist`,
  `/api/staff/applydesk/settings`, `/api/staff/access`, `/api/staff/progress`
- Customer: `/api/account`, `/api/me/details-checklist`, `/api/me/applydesk/confirm-team`, `/api/matches`

## 4. Order

#53, #54, #55, #57, #58, #59, then #56 (Task 8 is still in review, so #56 may change).

## 5. Reporting

- One new GitHub issue per bug: labels `apply-desk` and `bug`, assignee `shebanideepak`. Include the exact
  curl command or clicks, what you expected, what happened, and the response or a screenshot.
- When an issue is done, comment on it with a pass/fail line for every "Check:" item, then leave it open for
  Deepak to close.
- Do not fix bugs on this branch unless Deepak assigns the fix to you. If he does: new branch from
  `apply-desk-autopilot-design`, then a PR into it.

## 6. Never

- Never push to `main`, never deploy, never run `wrangler ... --remote`, never run SQL on the live database.
- Never commit `.dev.vars`, keys, passwords or real customer data.
- Never turn on `GRADHARBOUR_SUBMISSIONS_ENABLED` and never send a real application to an employer.
