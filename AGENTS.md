# Rules for people and AI agents

## Start here

Before anything else, read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/DATA-MODEL.md](docs/DATA-MODEL.md) and [docs/WORKFLOWS.md](docs/WORKFLOWS.md). For Apply Desk, also read [the handoff](docs/superpowers/HANDOFF-apply-desk-autopilot.md) and [the testing guide](docs/superpowers/TESTING-GUIDE-apply-desk.md).

These rules apply to everyone who changes this repository or the live GradHarbour site, including ChatGPT, Codex and Claude.

## Applying for jobs for a customer

When anyone asks to apply for jobs, search for jobs or tailor CVs for a GradHarbour customer, first read
[apply-desk/PLAYBOOK.md](apply-desk/PLAYBOOK.md) and follow it from A to Z. It lists every place to search, which jobs
to apply for, how to fill forms truthfully, what to hand back to the customer, how to record each application and what
to report. When a founder or Akash asks to change one of those rules, edit PLAYBOOK.md (branch and pull request as below)
and add a line to its change log.

CVs and cover letters follow [apply-desk/CV-RULES.md](apply-desk/CV-RULES.md). Who does what (job search, screening, CV
writing, CV checking, applying, tracking, and the Quality department that checks everyone) is in
[apply-desk/COMPANY.md](apply-desk/COMPANY.md). Change those files the same way when asked.

## Shared development handoff

1. Read [project context](PROJECT_CONTEXT.md), [progress](PROGRESS.md), [roadmap](ROADMAP.md) and [local QA](QA_TEST_PLAN.md). For Apply Desk, also read issue #60 and the handoff in docs/superpowers. CLAUDE.md already imports this file.
2. Check the issue, pending PRs and current branch tip. Coordinate one writer per task. Start a personal branch from the latest apply-desk-autopilot-design and target that branch in the PR. Never force-push or overwrite another contributor's work.
3. Use fictional customers, local D1 and mocked providers. Keep real submissions and public wording switches off. The founder who asked for a change approves it (see below).
4. Record tests, limitations, decisions and remaining work in the issue and PROGRESS.md. Link the PR and hand off the branch and commit. Keep credentials, personal records and private chat transcripts out of all handoffs.

## Either founder ships their own changes

Akshay (@Akshaykumarnarappanavar) and Deepak (@shebanideepak) are equal owners of this repository. Neither needs the
other's approval. Changes made by either of them, or by an AI working for either of them, go to the same site.

1. Never push to `main`. Work on a short branch and open a pull request, so every change has a record and the checks run.
2. When every check passes, the founder who asked for the change (or their AI, on their instruction) merges it and
   publishes that `main` commit to the live site. Write the commit and the site version in the pull request.
3. Changes to access, owners, deleting, engine switches or real employer submissions need a founder's written OK
   (Akshay or Deepak) in the pull request.
4. Before starting, fetch the latest `main` and check open pull requests, so two people do not change the same thing.

## Customer data stays safe

1. Never delete, overwrite, reset or bulk-edit live records. Never run SQL by hand on the live database without a founder's written OK (Akshay or Deepak).
2. Migrations in `drizzle/` only add tables, columns or indexes. Never drop or rewrite existing tables or columns.
3. Export the live database before publishing a release that adds a migration.
4. Never put keys, passwords, tokens or customer files in the repository. Secrets stay in the host's secret settings.
5. Keep `GRADHARBOUR_SUBMISSIONS_ENABLED=false` unless a founder (Akshay or Deepak) approves real employer submissions in writing.

## Before a pull request

1. Run `node server/build.mjs` and every `server/check-*.mjs`. All must pass.
2. Public copy never says applications are automated. No made-up reviews, numbers, logos or ratings. No personal visa advice. Ireland only. Prices stay off the site.
