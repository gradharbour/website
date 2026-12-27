# The workflow (16 steps)

This is the one step list for ApplyJet. Agent files in `.claude/agents/` point here for step numbers and commands. How a run starts and ends, the limits and the gates are in `AGENTS.md`. The candidate is defined in `profile/`; for a client the same folders are in `clients/<id>/` and every command gets `--client <id>`. The texts in `prompts/`, `.claude/agents/` and `.claude/skills/` can be changed in the dashboard: always take them with `python tools/config.py prompt|agent|skill <id>`. Every command runs from the repo root, and `python tools/applyjet.py <subcommand> --help` prints its arguments. The tools in brackets are what each subcommand wraps; run them directly when `applyjet.py` is not available.

```mermaid
flowchart TD
  A[1. Search<br/>applyjet find] --> B[2. Shortlist<br/>filters + duplicate check]
  B --> C[3. Open-check<br/>applyjet open-check]
  C --> D[4. Read JD<br/>applyjet jd, 25 keywords]
  D --> E[5. Evaluate<br/>job-eval 1-5, gate 4.0]
  E --> F[6. Write resume<br/>prompt resume + applyjet projects]
  F --> G[7. Humanise]
  G --> H[8. Build .docx<br/>applyjet build]
  H --> I[9. Gates<br/>applyjet gates]
  I -->|fail| F
  I --> J[10. Cover letter<br/>applyjet letter, when asked]
  J --> K[11. Log<br/>notes, dashboard]
  K --> L[12. Keep it private]
  L --> M[13. Hand over<br/>a person sends it]
  M --> N[14. Track]
  N --> O[15. Replies: the website]
  O --> P[16. Follow-up and outreach drafts]
  Q[(profile/)] -.-> E
  Q -.-> F
  T[(Tracker)] -.-> B
```

Only a person does these: sign-ins, account creation, passwords, CAPTCHAs, consent boxes, sending an application, and sending any email or message. This folder prepares everything and hands the job over as ready to submit.

Every run starts as `AGENTS.md` section 4 says: setup check, the settings from the dashboard, the schedule. Then `python tools/applyjet.py next` says what is waiting.

## 1. Search (jobs posted in the last 7 days)

`python tools/applyjet.py find --days 7 --max 40` [`tools/find_jobs.py`]. It combines every source in `docs/sources.md`, applies the filters, flags jobs already in the tracker as `tracked as <id>`, and writes `jobs/candidates.json` (company, title, location, url, source, posted, way, remote_in, marks, top_tier, points, why_first, flags). Jobs at another place or with another way of working are only counted ("Left out: ..."). For one search somewhere else: `--place "Berlin, Germany"` (may be repeated) and `--way any`, `onsite` or `remote`.

By hand, per source:
- Places: `python tools/world.py me` prints the ones that count. `<place>` below is each of them; for remote only add `remote`.
- LinkedIn: `python tools/firecrawl.py search 'site:linkedin.com/jobs/view "<keyword>" "<place>"' --tbs qdr:w --limit 20`
- The employers' own job boards: `python tools/ats_boards.py --days 7`. An employer that is missing: `python tools/find_board.py "Acme" --add`.
- LinkedIn's public listings (home connection only) are part of `python tools/applyjet.py find`.
- Indeed: the Indeed connector (`search_jobs`, with the country and town of the place) when the agent has it; otherwise Firecrawl search on the Indeed site of that country.

Search keywords and target roles come from the targets in `profile/candidate.json`: `search_keywords`, else `roles`. The example profile says `"built_in_search": true` there and uses the example lists of `tools/companies.py`; leave that line out of your own profile.

## 2. Shortlist

Keep a job only if all hold:
- `python tools/world.py check --id <id>` does not leave it out: place, way of working, right to work, citizenship, clearance, language and pay (`AGENTS.md`, "Work anywhere").
- Level fits: the JD asks for no more years than `targets.max_years_required`, and the title has no word of `targets.avoid_title_words`. `tools/companies.py` flags these. Without these fields there is no limit.
- Not already in the tracker: drop rows flagged `tracked as <id>`, and check by hand with `python tools/tracker.py dup "<Company>" "<Role>"`.
- Company rules in `profile/candidate.json`.

Rank: `targets.priority_employers` first, then the profile's priority roles.

## 3. Open-check

`python tools/applyjet.py open-check "<url>"`. Closed, expired, redirected to a generic careers page or "no longer accepting applications": log status `closed` and build nothing. Run it again right before submitting (step 13).

## 4. Read the JD

`python tools/applyjet.py jd "<url>"` [`tools/jd_fetch.py`] saves `jobs/jd_<Company>_<Role>.txt`. Keep the posting itself (title, about the role, responsibilities, requirements, benefits); drop menus, cookie text and apply-button text. A line `LEFT OUT` names what the tool dropped itself; `--take` brings a part of it back. Fill in the prompt `jd_analysis` and save it as `jobs/jd_<Company>_<Role>.json`: must-haves, years, languages, location, salary, apply route (Workday, Greenhouse, Ashby, Lever, LinkedIn Easy Apply, email) and any sign-in, plus 25 keywords (`python tools/keyword_score.py extract jobs/jd_<Company>_<Role>.txt` gives a starting list).

## 5. Evaluate

Follow the skill `job-eval`: a match table, a legitimacy tier and one score from 1 to 5, saved to `jobs/eval_<Company>_<Role>.md`. Gate: 4.0 or more builds; 3.5-3.9 builds only with a reason the candidate gave; below 3.5 skips. The tracker's `fit` = score x 20 (4.3 gives 86).

## 6. Write the resume

Follow the prompt `resume` (`python tools/config.py prompt resume`; it wins over every other resume rule) and `docs/resume_rules.md`. Facts only from `python tools/config.py facts` (that is `profile/facts.md` with what the candidate added in the dashboard) and `profile/projects_certs.md`. Write `resumes_md/<Company>_v8.md`. Only current `resumes_md/*_v8.md` files may be read as a style example; older files are history, never a fact source (`resumes_md/README.md`).

Projects: `python tools/applyjet.py projects jobs/jd_<Company>_<Role>.txt` [`tools/pick_projects.py`] picks 0-3 JD-relevant project lines; paste only those.

Markdown shape the builder expects (no name or contact line: the builder prints them from the profile):

```markdown
## Professional Summary
<as the prompt says>

## Key Skills
- **Group name:** comma list
- **Group name:** comma list

## Professional Experience
**<Job heading fitted to this JD, real level word kept>**
<Company> | <Location> | <Month YYYY> – <Month YYYY or Present>

- bullet

## Selected Projects
- **<Project (context, year)>:** one line

## Education
- ...

## Certifications
- ...

## Key Optimizations Summary
- notes for the candidate (stays in the .md, never in the .docx)
```

When `python tools/docstyle.py` says that the look puts the company first, the file starts with `Headline: <3-7 words>`, has `## Core Competencies` (one line, `A | B | C`) in the place of Key Skills, and `## Skills` as the last section before the notes (section 14.1 of the prompt). The jobs are written the same way for every look.

Leave out `## Selected Projects` when `projects` says none fit. Which sections a resume has, their names and their order can be changed in Customize; `python tools/config.py brief` prints what counts.

## 7. Humanise

`python tools/humanize_check.py resumes_md/<Company>_v8.md "<keywords>"` must print `Humanise check: clean`. The rules are in the prompt `humanise`. Then `python tools/claims.py resumes_md/<Company>_v8.md`: what it names is not in the facts of that job.

## 8. Build the .docx

`python tools/applyjet.py build resumes_md/<Company>_v8.md <Code> --id <id>` [`tools/md2docx_v7.py`, `tools/docmeta.py`] writes `resumes/<prefix>-<Code>.docx` and prints the keyword score. `<prefix>` is the file prefix in `profile/candidate.json` (for the owner: `Alex-Morgan`); `<Code>` rules are in `.claude/agents/resume-writer.md`.

## 9. Gates

`python tools/applyjet.py gates resumes_md/<MdName>.md jobs/jd_<Company>_<Role>.txt resumes/<prefix>-<Code>.docx --id <id>` prints one PASS or FAIL line per gate. Any FAIL goes back to step 6 with an exact fix list.

The gates, what passes and which of them are required: `AGENTS.md` section 7. Page fill and the CV Forge audit score are optional: a WARN there is worth a look and never blocks.

At an honest ATS ceiling below the limit (every remaining gap is untrue), the resume is sent only with the candidate's OK. Never add false claims to chase the score.

## 10. Cover letter (only when the form asks for one)

Write `resumes_md/<Company>_<Role>_CoverLetter.md` with the prompt `cover_letter` (220-300 words), then `python tools/applyjet.py letter resumes_md/<Company>_<Role>_CoverLetter.md <Code> --id <id>` [`tools/letter2docx.py`] builds `resumes/<prefix>-Letter-<Code>.docx`.

## 11. Log

`build --id` and `gates --id` have recorded the resume, scores and results already, and `gates --id` sets the status to `tailored` when every required gate has passed. Note the apply route and any sign-in: `python tools/applyjet.py set <id> "notes=<...>"`.

## 12. Keep it private

Nothing a run made goes into git: profile, resumes, letters, postings, lists and clients are personal, and `.gitignore` keeps them out. The candidate opens the papers on the computer or in the dashboard.

## 13. Hand over

Run `open-check` and `gates` again; both must pass. Then `python tools/applyjet.py set <id> "handoff=READY_TO_SUBMIT: prepare mode, <portal and answers>"` and stop. A named person of the team fills in the form, ticks what has to be ticked and sends it.

- Something only a person can do, or a missing answer: `python tools/applyjet.py set <id> "handoff=WAITING: <what the human must do> <url>"`. The status stays as it is and `next` lists the job under HUMAN.
## 14. Track

The person who sent it logs it: `python tools/applyjet.py log <id> applied --self --note "<answers used>"`. That sets the date and the follow-up day (7 days later, or what the settings say).

## 15. Replies

The website reads the job mail that customers pass on. This folder reads no mailbox. A reply that a person tells you about: `log` with status `interview`, `rejected` or `offer`.

## 16. Follow-up and outreach

For top-tier companies, a referral request first; otherwise a cold email to a recruiter; a follow-up when it is due. Drafts only. The role is off here: `python tools/config.py brief`.
