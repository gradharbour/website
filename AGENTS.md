# Rules for people and AI agents

These rules apply to everyone who changes this repository or the live GradHarbour site, including ChatGPT, Codex and Claude.

## Shared development handoff

1. Read [project context](PROJECT_CONTEXT.md), [progress](PROGRESS.md), [roadmap](ROADMAP.md) and [local QA](QA_TEST_PLAN.md). For Apply Desk, also read issue #60 and the handoff in docs/superpowers. CLAUDE.md already imports this file.
2. Check the issue, pending PRs and current branch tip. Coordinate one writer per task. Start a personal branch from the latest apply-desk-autopilot-design and target that branch in the PR. Never force-push or overwrite another contributor's work.
3. Use fictional customers, local D1 and mocked providers. Keep real submissions and public wording switches off. Akshay is the primary project owner. Obtain his explicit approval before any production change in addition to the existing release rules below.
4. Record tests, limitations, decisions and remaining work in the issue and PROGRESS.md. Link the PR and hand off the branch and commit. Keep credentials, personal records and private chat transcripts out of all handoffs.

## Deepak approves every change

1. Never push to `main`. Work on a short branch and open a pull request. It merges only after Deepak (@shebanideepak) approves it.
2. Publish only an approved `main` commit to the live site. Write the commit and the site version in the pull request.
3. Changes to access, owners, deleting, engine switches or real employer submissions need Deepak's written OK in the pull request.

## Customer data stays safe

1. Never delete, overwrite, reset or bulk-edit live records. Never run SQL by hand on the live database without Deepak's written OK.
2. Migrations in `drizzle/` only add tables, columns or indexes. Never drop or rewrite existing tables or columns.
3. Export the live database before publishing a release that adds a migration.
4. Never put keys, passwords, tokens or customer files in the repository. Secrets stay in the host's secret settings.
5. Keep `GRADHARBOUR_SUBMISSIONS_ENABLED=false` unless Deepak approves real employer submissions.

## Before a pull request

1. Run `node server/build.mjs` and every `server/check-*.mjs`. All must pass.
2. Public copy never says applications are automated. No made-up reviews, numbers, logos or ratings. No personal visa advice. Ireland only. Prices stay off the site.
