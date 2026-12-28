# Local QA · 14 December 2026

Use a fresh checkout, fictional identities and local storage. Do not copy production secrets or customer data. Leave submissions disabled. Block external browser traffic and use stubs for providers. Never use remote D1.

## Repeat the checks

Use Node 24 from .nvmrc, Python 3.13 in a virtual environment and Wrangler 4. Install Playwright and Chromium separately for the browser regression, or set CHROME_PATH to local Chrome. Use a parent tools directory for npm packages so they stay outside the repo. On Windows, ensure Git Bash resolves a working Node 24 executable.

```sh
python -m pip install -r applyjet/requirements.txt
sh scripts/run-checks.sh .
# The tests of applyjet/: applyjet/gradharbour/upstream/README.md, "Tests"
node scripts/test-blocked-queue.mjs
node scripts/test-cloud-queue.mjs
wrangler d1 migrations apply gradharbour --local
wrangler dev --local --ip 127.0.0.1 --port 8791 --local-protocol https --var GRADHARBOUR_ACCOUNT_ORIGIN:https://127.0.0.1:8791 --var GRADHARBOUR_SUBMISSIONS_ENABLED:false --var GRADHARBOUR_EMAIL_DNS_CHECK:off
```

All 33 Worker checks and 73 Python tests passed locally. The Chrome regression ran with stubbed API responses and a 390-pixel viewport. Local D1 applied through 0034. HTTPS smoke checks returned 200 for /, /services and /login, 303 for anonymous /dashboard and /staff, and 401 for anonymous /api/me and /api/staff/apply-queue. Direct sign-in requires configured secrets. The email and Google checks use test mail and signing keys. No real login, mail or provider delivery was tested.

`server/check-dashboard-look.mjs` (part of `run-checks.sh`) guards the Apple-style look of `/staff` and `/dashboard`: `glass.css` loads last on both pages, text and button colours meet 4.5:1 contrast in light and dark, and no green or teal brand colour is left among its tokens.

## The whole way of an application

```sh
node server/build.mjs
node scripts/apply-path.mjs        # PICTURES=<folder> keeps pictures, LOUD=1 says more when it stops
```

About a minute. It needs Chrome and the Python of `applyjet/`. Two made-up customers, one made-up computer, a made-up employer on this computer, and the website's real code: Start applying, the customer's inbox, the facts, a job, a CV, the team's yes, the form in a real browser, the answers of the AI and of a person, "Approve and submit", an interview by email, and what the customer and Operations show at the end. After each step it reads the database and the files. Claude, Google and the employer are played, so it says nothing about how good a CV or an answer is. Run it after a change to ApplyJet, the Apply queue or the cloud browser. It is not part of `run-checks.sh`.

## Acceptance evidence and remaining work

| Open issue | Local evidence | Still to check |
| --- | --- | --- |
| #53 | Application answers and customer setup checks passed, including validation, retained answers and consent gating. | Walk every field and checklist group in the browser, including placeholders and stale values. |
| #54 | Autopilot and isolation checks passed for blocked actions, reasons and owner cleanup. Chrome confirmed #62 fix. | Repeat across two signed-in customer views and Operations. |
| #55 | Vault and autopilot checks passed for redaction, reveal audit, access and temporary code expiry. | Resolve admin exception. Check the browser and multi-location KV behavior in an isolated test environment. |
| #56 | Take conflicts and transitions exercised in the server suite. Browser test covers staff and owner across seven blocked states and confirmation cancel/accept. | Exercise unblocked panel, concurrent browsers and customer refresh. #63 remains. |
| #57 | Pack, proof, URL deduplication, 90-day employer rule and owner closure covered. | Confirm same-title variants and proof prompts end to end. |
| #58 | Watchdog, digest, count and cleanup checks passed in synthetic fixtures. | Inspect rendered health states and captured message content with a local sink. |
| #59 | Stub checks cover human checkpoints, named approval, page recheck, closure and no duplicate submission. #66 adds missing/false global switch and cloud disabled after start. | #63 blocks full phone acceptance. No provider adapter ships. Verify reject, idle cleanup and wrong user in the mock UI. |

For a failure, record commit, redacted steps, expected and actual outcomes and the regression check. Link the PR before closing. A passing fixture is evidence for its assertions only.
