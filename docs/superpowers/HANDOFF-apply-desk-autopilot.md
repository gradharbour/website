# Apply Desk autopilot: shared build handoff (Deepak + Akshay)

Read this first, then the spec and the plan. Any Claude session working on this build starts here.

- Spec: `docs/superpowers/specs/2026-12-13-apply-desk-autopilot-design.md`
- Plan: `docs/superpowers/plans/2026-12-13-apply-desk-autopilot.md`
- Progress notes (every task, ruling and deferred minor, in order): `docs/superpowers/progress/2026-12-13-apply-desk-autopilot.md`

## Where the build is (13 Dec 2026)

| Task | State |
| --- | --- |
| 1-6, 17, 13 | Live (PR 46, `add5ba4`, migration 0032 applied) |
| 7, 8, 9, 10, 14, 15, 16, 18, 19, 20 | Built and reviewed on this branch, not released. This includes the Apply queue view (8, with the cloud controls from issue #63), the cloud run glue script (9) and the agents and routine prompt (10). |
| 11 Public wording draft (gated) | In Akshay's PR #61, waiting for the founder's written OK |
| 12 Docs and full verification | Done with the commit "docs: Apply Desk autopilot operations" |

Tasks 1-10 and 13-20 are done on this branch; Task 11 is in PR #61. Branch `apply-desk-autopilot-design` holds all of it
except Task 11. **The branch now waits for the final whole-branch review and for the founder's OK to merge and deploy.**
Migrations 0033 (support inbox) and 0034 (cloud sessions) are not live yet.

Open questions for the founder (no one has decided them):
(a) Cloud apply on the job-board route signs in to LinkedIn or Indeed from the customer's vault entry
(`applydeskCloudVaultSignIn`), but `apply-desk/AUTOPILOT.md` says nothing types a password.
(b) `apply-desk/CLAUDE.md` says never use Easy Apply or Indeed Apply, while the spec and this handoff allow a team member to
use them by hand with the customer's consent.

## Task board (assign tasks to each other here)

GitHub Issues in gradharbour/website with label `apply-desk`:
https://github.com/gradharbour/website/issues?q=label%3Aapply-desk

- Assign a task to someone with the Assignees box; GitHub notifies them.
- New task: open an issue, label `apply-desk` (and `owner-todo` if only Deepak can do it), assign it, and write
  `cc @shebanideepak @Akshaykumarnarappanavar` in the first comment so both get every update.
- Done: link the PR in the issue and close it. Claude can read the board with
  `gh issue list -R gradharbour/website --label apply-desk`.
- Both of you: on the repo page click Watch, then Custom, then tick Issues and Pull requests.


- Task 11 (Akshay): the wording is a draft in PR #61; it goes live only with the founder's written OK.
- Everything else is built on this branch; the next step is the final whole-branch review.

Each person works on their own branch cut from `apply-desk-autopilot-design`
(e.g. `apply-desk-task-11`) and opens a PR into `apply-desk-autopilot-design`, never into `main`.
Pull before starting; never push to someone else's branch; never force-push.

## How to build a task

1. `git fetch && git checkout -b apply-desk-task-N origin/apply-desk-autopilot-design`
2. Read the task in the plan, its rulings and carry-overs in the progress notes (search "Task N").
3. Real TDD: failing check first, then code. Checks: `sh scripts/run-checks.sh .` (
   runs every `server/check-*.mjs` in `.github/workflows/checks.yml`), Python: `python -m pytest -q apply-desk/tests`.
4. Have the work reviewed (a fresh reviewer, against the plan and spec), fix findings, then open the PR.
5. Add your lines to the progress notes file in the same PR.

## Rules that bind everyone

- Never push to `main`; the founder who asked for a change (Akshay or Deepak) approves its merge and deploy (see `AGENTS.md`).
- `drizzle/0032` is LIVE: never edit it. New schema goes in `drizzle/0034+`, registered in `drizzle/meta/_journal.json`.
- `server/*.mjs` share one scope, no imports; `node server/build.mjs` bundles. No npm.
- Never put keys, passwords, tokens, customer files or real CVs in the repo. Secrets go in with `wrangler secret put`.
- Never run SQL on live, never delete or bulk-edit live records without written OK.
- Software never types portal passwords or codes, never solves CAPTCHAs, never clicks LinkedIn Easy Apply or Indeed Apply.
- Public or legal wording stays behind owner-only settings (`teamDecidesLive`, `accountAccessLive`, default false).
  `GRADHARBOUR_SUBMISSIONS_ENABLED` stays false.
- Form boxes: label only, no example text.

## Open items before release (Deepak)

Set `GRADHARBOUR_PORTAL_VAULT_KEY`; create KV `APPLYDESK_CODES`; check MX before Email Routing; approve the public
wording. Open questions: employment agency licence, Google OAuth verification, Workers Paid ($5), billing terms,
job Gmail address, salary per role type.

Note: several late reviews were short; the final whole-branch review must re-check Tasks 18, 19, 20 and 7 closely.
