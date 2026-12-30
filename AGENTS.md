# Rules for people and AI agents

## Start here

These rules are for every person and every AI: ChatGPT, Codex, Grok, Claude, Gemini, Copilot. [docs/README.md](docs/README.md) says which guide to read for which task and where everything stands; [docs/STEPS.md](docs/STEPS.md) has the steps for the business and the project.

Before anything else, read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/WORKFLOWS.md](docs/WORKFLOWS.md). For ApplyJet, also read [docs/APPLYJET.md](docs/APPLYJET.md).

For every question about data, open [docs/DATA-MAP.md](docs/DATA-MAP.md) first. It says what each table, column, stored file and setting holds. It is long, so read its top and then only the tables you need. [docs/DATA-MODEL.md](docs/DATA-MODEL.md) says how they hang together, how the database is changed, and how a customer's data leaves.

These rules apply to everyone who changes this repository or the live GradHarbour site, including ChatGPT, Codex and Claude.

## Applying for jobs for a customer

When anyone asks to apply for jobs, search for jobs or tailor CVs for a GradHarbour customer, first read
[applyjet/gradharbour/rules/PLAYBOOK.md](applyjet/gradharbour/rules/PLAYBOOK.md) and follow it from A to Z. It lists every place to search, which jobs
to apply for, how to fill forms truthfully, what to hand back to the customer, how to record each application and what
to report. When a founder or Akash asks to change one of those rules, edit PLAYBOOK.md (branch and pull request as below)
and add a line to its change log.

CVs and cover letters follow [applyjet/gradharbour/rules/CV-RULES.md](applyjet/gradharbour/rules/CV-RULES.md). Who does what (job search, screening, CV
writing, CV checking, applying, tracking, and the Quality department that checks everyone) is in
[applyjet/gradharbour/rules/COMPANY.md](applyjet/gradharbour/rules/COMPANY.md). Change those files the same way when asked.

## Shared development handoff

1. Read [project context](PROJECT_CONTEXT.md), [progress](PROGRESS.md), [the plan](docs/AUTO-APPLY.md) and [local QA](QA_TEST_PLAN.md). For ApplyJet, also read docs/APPLYJET.md. CLAUDE.md already imports this file.
2. Check the issue, pending PRs and current branch tip. Coordinate one writer per task. Start a personal branch from the latest `main` and target `main` in the PR. Never force-push or overwrite another contributor's work.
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

## The look

Before changing colours, cards, icons, graphs or the menu of Operations, read [docs/LOOK.md](docs/LOOK.md): it says where each of them stands. The website keeps its own look and stays blue; the customer's dashboard shares only the seven colours.

## Services: the website and Operations always match

Akshay, 27 Dec 2026: when a service is added, renamed, reworded or taken off sale, change it on the website **and** in Operations in the same pull request.

1. `server/services.mjs` is the one list, and all code reads it: never write a service or its name anywhere else in the code. `onSale: false` takes a service off sale; the customers who have it keep it until an owner presses "Move to today's services" at the customer, which gives what stands in `becomes`.
2. The website: the cards on the home page, `/services`, the choices in `contact.html` and `book.html`, `dist/funnel-config.js`, the FAQ and `dist/llms.txt`.
3. Operations follows by itself. By hand only: which service the fit check suggests (`recommendFunnelService` in `server/funnel.mjs`) and the knowledge library (`server/knowledge-seed.mjs`).
4. `node server/check-services-connected.mjs --list` names every place that differs from the list, so you know what to change next; it and `server/check-facts.mjs` fail until all agree. After publishing, an owner publishes the changed answers in the knowledge library.

## Customer data stays safe

1. Never delete, overwrite, reset or bulk-edit live records. Never run SQL by hand on the live database without a founder's written OK (Akshay or Deepak).
2. Migrations in `drizzle/` only add tables, columns or indexes. Never drop or rewrite existing tables or columns. Every new table and column needs its line in `docs/data-map.json`, and so does a new setting or a new kind of stored file. Then run `node scripts/data-map.mjs`. `server/check-data-map.mjs` fails until both are done. All steps: [docs/DATA-MODEL.md](docs/DATA-MODEL.md), section 2.
3. Export the live database before publishing a release that adds a migration.
4. Never put keys, passwords, tokens or customer files in the repository. Secrets stay in the host's secret settings.
5. Keep `GRADHARBOUR_SUBMISSIONS_ENABLED=false` unless a founder (Akshay or Deepak) approves real employer submissions in writing.

## Before a pull request

1. Run `sh scripts/check-code.sh .`, `node server/build.mjs` and every `server/check-*.mjs`. All must pass.
2. Public copy never says applications are automated. No made-up reviews, numbers, logos or ratings. No personal visa advice. GradHarbour is for job seekers in every country, not only in Ireland. Our team decides which roles to apply for and the customer can stop an application: never write that customers approve or choose each role. Prices stay off the site.
3. How we find jobs and apply is ours alone (Deepak, 23 Dec 2026). Nothing a visitor or a customer can read names our tools or says that AI or a robot applies: no page, no dashboard, no email, report, file name or answer of the server. Nothing claims that we use no software either: that would be untrue. The scripts and styles of `/staff` are served to the team only. `server/check-team-only.mjs` checks all of it.
4. Every page that changed is looked at on a phone and on a tablet, upright **and on its side** (Akshay, 28 Dec 2026). In a browser check, `page.sideways()` of `scripts/browser-probe.mjs` turns the device (844 x 390 and 1024 x 768).
