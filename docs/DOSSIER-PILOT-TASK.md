# Task for Codex: Dossier pilot, then the Apply Desk improvements

Owner: Akshay (@Akshaykumarnarappanavar). Written by Claude, 14 Dec 2026. Plan and reasons: `docs/DOSSIER-EVALUATION.md`.

You will work on this for a long time and may be stopped. **Work in phases. After every phase, commit, push and update
`pilot/dossier/STATUS.md`.** When you start (or restart), read `pilot/dossier/STATUS.md` first and continue from the
first unfinished step. Never redo a finished phase.

## Rules (read before anything else)

1. Follow `AGENTS.md`. Never push to `main`, never merge, never deploy, never run SQL on the live database, never
   touch https://gradharbour.com or Cloudflare. `GRADHARBOUR_SUBMISSIONS_ENABLED` stays `false`.
2. **No real customer data.** Use only the fictional customers you create below, named `demo-pilot-1`, `demo-pilot-2`
   and `demo-pilot-3` (Apply Desk's `.gitignore` only keeps `clients/demo-*`). Emails end in `@example.invalid`.
   No visa, nationality, date of birth or real phone numbers anywhere.
3. **Dossier is AGPL-3.0. Do not copy any Dossier source code into this repository.** Read its docs and run it as a
   separate program. When you build our own versions of its ideas (phase 6), write them from scratch and record in
   the PR which Dossier behaviour each one is based on.
4. Never put API keys, tokens or passwords in the repo, a commit, an issue or a PR.
5. If a step needs something you do not have (an AI key, a paid service, a login), **do not stop the whole task**:
   write the blocker in `STATUS.md`, skip that step, and carry on with everything else.
6. Tell the truth in results. If a number could not be measured, write "not measured" and why.

## Branch

```
git fetch origin
git checkout -b codex/dossier-pilot origin/apply-desk-autopilot-design
```

All work goes on `codex/dossier-pilot`. The PR at the end targets `apply-desk-autopilot-design`.

## Phase 1: Set up (checkpoint: STATUS.md lists versions and what works)

1. Read `apply-desk/README.md`, `apply-desk/CLAUDE.md`, `apply-desk/tailor.py`, `apply-desk/prompts/resume_prompt_v5.md`,
   `apply-desk/applydesk/` and `docs/DOSSIER-EVALUATION.md`.
2. `cd apply-desk && python -m pip install -r requirements.txt && python -m pytest -q tests` must pass (73 tests).
   Install LibreOffice if you can, so CVs render to PDF and pages can be counted.
3. Clone Dossier **outside this repo** (for example `../dossier-pilot-app`):
   `git clone --depth 1 https://github.com/AienTech/dossier`. Run it with SQLite
   (`DATABASE_URL=file:./dossier.db`) by Docker or Node, as its README says. Turn off its outbound calls that are
   not needed (usage ping, announcements, update checks; see its `DEVELOPMENT.md` and `.env.example`).
4. Dossier needs an AI provider to write. If no API key is available, use its MCP connector with a personal token
   and the `save_application` path (you write the documents following `get_profile`'s `howToWrite`). Record which
   way you used. Never put the token in the repo.
5. Create `pilot/dossier/STATUS.md` with: date, both commit SHAs (ours and Dossier's), tool versions, which AI model
   wrote each system's CVs, and blockers.

## Phase 2: Fictional customers and real adverts (checkpoint: inputs frozen and committed)

1. Make 3 fictional customers with `python new_client.py demo-pilot-N ...` and fill `profile.md`, `record.md`
   (the confirmed facts), `base_resume.md`, `answers.md`:
   - `demo-pilot-1`: MSc Data Analytics graduate (Dublin), 1 year analyst internship, Python, SQL, Power BI, 3 projects.
   - `demo-pilot-2`: QA / software test engineer, 4 years, manual + Selenium/Playwright, API testing, Jira, ISTQB Foundation.
   - `demo-pilot-3`: MSc Marketing graduate, 1 year marketing assistant, social media, Google Analytics, 2 projects.
   Give each at least 4 projects or extra items, so selection matters. All facts are invented; dates and numbers
   must be consistent.
2. Pick **5 real, currently open public job adverts in Ireland** that fit these profiles (mix of data, QA and
   marketing; at least one that fits a profile only partly). Save each as plain text with its URL and the date you
   read it. Use each advert with all 3 customers: **15 pairs**.
3. Put inputs under `apply-desk/clients/demo-pilot-*/` and `pilot/dossier/adverts/`. Commit them. From now on they
   do not change.

## Phase 3: Run both systems on the 15 pairs (checkpoint: 30 CVs saved)

1. **Apply Desk:** for each pair, `python tailor.py prep`, write the CV as `CLAUDE.md` and prompt v5 say, then
   `python tailor.py build`, up to 3 attempts. Save the final CV, its audit score, ATS Hound score, attempts, pages,
   time and tokens if known.
2. **Dossier:** load the same customer into Dossier (one profile per customer; **start a fresh Dossier database
   for each customer**, because Dossier shares name and contact details across profiles). Paste the same advert as
   a new application, produce the tailored resume, download the PDF. Save the same measurements.
3. Save outputs in `pilot/dossier/out/<pair>/applydesk/` and `.../dossier/`.

## Phase 4: Score fairly (checkpoint: results table committed)

For all 30 CVs:
1. Apply Desk's `resume_audit` score and ATS Hound score against the advert.
2. **Strict fact check**: every number, percentage, year, date, credential, employer and project name in the CV
   must appear in that customer's `record.md`. The advert can only supply the employer and the role name. Count
   unsupported facts per CV and list them.
3. Pages (2 or fewer), and whether any contact detail, visa or nationality was sent in a prompt.
4. Project selection: for each pair, which projects each system chose, and whether they are the most relevant to
   the advert (write a one-line reason).
5. Make a **blind pack** for people to review: `pilot/dossier/blind/pair-XX-A.pdf` and `-B.pdf`, with A/B assigned
   at random and the key in `pilot/dossier/blind-key.json`.
6. Write `docs/DOSSIER-PILOT-RESULTS.md`: one table (pair, system, audit, ATS, unsupported facts, pages, attempts,
   time), the averages, the minimums and your conclusion.

**Decision rule** (from `DOSSIER-EVALUATION.md`):
- Any Dossier hard-gate failure (an unsupported fact, contact or visa details in a prompt, more than 2 pages) rules
  out running Dossier as a service.
- Dossier "wins" only if it beats Apply Desk by 5 or more audit points with no gate failures. The blind review by
  people comes later; mark the decision **provisional** until it is done.
- Otherwise (the expected result): **go to phase 5 (option C)**.

## Phase 5: Build Dossier's best ideas into Apply Desk (option C)

Write each as our own code, with tests in `apply-desk/tests/`. Keep every existing test passing.

1. **Strict fact guard as a hard gate** (`apply-desk/applydesk/factguard.py`): after a CV is written, find numbers,
   percentages, years, dates, credentials and proper names. Each must be in the customer's `record.md`. The advert
   never vouches for a customer fact (an advert's "5+ years Python" must not let "5 years" through). Any
   unsupported fact fails the build with a clear list. Wire it into `tailor.py build`'s pass rule.
2. **Code-based selection** (`apply-desk/applydesk/select.py`): before writing, rank the customer's projects and
   extra items against the advert's requirements and skills (word and skill overlap). Keep the best 3 projects and
   5 items. Write the chosen ones, with reasons, into `brief.md` so the writer only sees what was chosen. Roles are
   never dropped.
3. **Keep personal details out of prompts:** `brief.md` and anything sent to a model must not contain email,
   phone, address, links, visa, nationality or date of birth. The CV header is added when rendering. Add a test.
4. **Regression:** re-run phase 3 and 4 for Apply Desk only on the same 15 pairs. The pass rate and average audit
   score must not drop, and unsupported facts must be 0. Add the before/after table to `DOSSIER-PILOT-RESULTS.md`.

## Phase 6: Checks and pull request

1. From the repo root: `node server/build.mjs` and every `server/check-*.mjs` must pass. In `apply-desk/`:
   `python -m pytest -q tests` must pass. If you added a browser test, say how to run it.
2. Update `PROGRESS.md` and `ROADMAP.md`. Open a PR from `codex/dossier-pilot` into
   `apply-desk-autopilot-design`, titled "Dossier pilot results and Apply Desk fact guard + selection". In the PR:
   what you did in simple English, the results table, the decision, what was not measured and why, and which Dossier
   behaviour each new module is based on. **Do not merge it.** Ask @Akshaykumarnarappanavar to review.
3. Comment on PR #64 with a link to your PR and the decision.

## Also, when you have time

Reply on PR #67 to Claude's review (the shared submissions switch, and the AGENTS.md approval line vs PR #65).
