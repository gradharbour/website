# Apply Desk autopilot: shared build handoff (Deepak + Akshay)

Read this first, then the spec and the plan. Any Claude session working on this build starts here.

- Spec: `docs/superpowers/specs/2026-12-13-apply-desk-autopilot-design.md`
- Plan: `docs/superpowers/plans/2026-12-13-apply-desk-autopilot.md`
- Progress notes (every task, ruling and deferred minor, in order): `docs/superpowers/progress/2026-12-13-apply-desk-autopilot.md`

## Where the build is (13 Dec 2026)

| Task | State |
| --- | --- |
| 1-6, 17, 13 | Live (PR 46, `add5ba4`, migration 0032 applied) |
| 14, 15, 16, 18, 19, 20, 7 | Built and reviewed on this branch, not released |
| 8 Operations Apply queue view | Built (`93fddc2`), checks pass, **not reviewed** |
| 9 Cloud run glue script | To do (needs 8) |
| 10 Deepak's agents per customer + routine prompt | To do (needs 9) |
| 11 Public wording draft (gated) | To do (independent) |
| 12 Docs and full verification | To do (last) |

Branch `apply-desk-autopilot-design` holds all of it. Migrations 0033 (support inbox) is not live yet.

## Task board (assign tasks to each other here)

GitHub Issues in gradharbour/website with label `apply-desk`:
https://github.com/gradharbour/website/issues?q=label%3Aapply-desk

- Assign a task to someone with the Assignees box; GitHub notifies them.
- New task: open an issue, label `apply-desk` (and `owner-todo` if only Deepak can do it), assign it, and write
  `cc @shebanideepak @Akshaykumarnarappanavar` in the first comment so both get every update.
- Done: link the PR in the issue and close it. Claude can read the board with
  `gh issue list -R gradharbour/website --label apply-desk`.
- Both of you: on the repo page click Watch, then Custom, then tick Issues and Pull requests.


- Deepak's Claude: Task 8 review, then 9, then 10.
- Akshay's Claude: Task 11 (wording is a draft; it goes live only with Deepak's written OK).
- Task 12 after 8-11 are merged into this branch.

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
