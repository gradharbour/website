# GradHarbour Apply Desk

The team's Claude Code toolkit for doing job applications for paying clients. It lives in the `apply-desk/` folder of
the GradHarbour website repo; clone the repo on any team computer and open this folder in Claude Code. Where client
files and keys live, and how to set up a new computer: `../docs/DATA-STORAGE.md`. In this folder,
`CLAUDE.md` is the playbook Claude follows. Setup: `pip install -r requirements.txt`, install LibreOffice
(the platform takes PDF CVs; without it you get DOCX only) and set up the agent link (`push/AGENT-LINK.md`: one key
per agent, kept in `%USERPROFILE%\.gradharbour`, never in a repo). Tests: `python -m pytest -q tests`.

## New client
`python new_client.py <client-id> --name "First Last" --candidate-id <GradHarbour candidate id> --permission-type "Stamp 1G"`
then fill `profile.md` (its `email` is the client's GradHarbour sign-in email), `record.md` (confirmed facts only),
`base_resume.md` and `answers.md` with the client.

## Daily routine (per client)
| Step | Who | Command / place |
|---|---|---|
| 1. Find | Claude | `python find_jobs.py <client>` then read `clients/<client>/shortlist.csv` |
| 2. Tailor | Claude | `python tailor.py prep\|build\|cover <client> <job_id>` until PASS (audit 85+, no red flags, keyword match 60+) |
| 3. Sync | Claude | `python push/sync.py <client>`: matches and tailored CVs (PDF + ATS Hound score and report) go to the platform; the fit score stays with the team |
| 4. The team decides | team member | approves the job + that exact CV on the Apply queue |
| 5. Apply | Claude + team member | `python apply.py list <client>` (refreshes approvals, holds the apply lease); Claude fills the employer portal in visible Chrome; you handle CAPTCHA/sign-in and say yes to the final Submit |
| 6. Log | Claude | `python apply.py log <client> <job_id> --confirmation "..."` |
| 7. Sync | Claude | `python push/sync.py <client>`: applications go up, the apply lease is released |
| 8. Track | Claude | `python apply.py outcome <client> <job_id> interview\|offer\|rejected\|withdrawn`, then `python push/sync.py <client>` |
| Mondays | Claude | `python push/sync.py --all`, then `python weekly.py` -> `clients/<client>/weekly/<week>.md/.html` |

A role that closed: `python apply.py close <client> <job_id> --reason "..."`. The next sync tells the platform, also
while the client's service is paused; a closed job gets no CV and is never READY.

Several agents can work at once: each has its own key (`--agent <name>`), takes the person's lease for a step before
it writes, and skips a step another agent holds. `python push/sync.py --roster` shows who holds what.

Why the decision comes after tailoring: the platform ties the team's approval to one CV version (a new CV upload
resets it to pending), so a team member approves the role and the exact CV we will send. The client approves nothing.

## LinkedIn optimisation
For clients who bought it: `python linkedin.py new|score|start|deliver|report|draft|agree <client>`. `draft` writes
`linkedin/draft.md` (headline, About, top skills, banner text from `record.md` only) for staff and customer review; it
never posts. `agree` checks the CV and LinkedIn give the same titles, employers and dates. The team fills
`linkedin/before.md` and `after.md` from the client's public profile and never signs in to their LinkedIn. The
profile gets a fixed 12-part score out of 100. `deliver` passes only when the after score is 80+ and above the before
score and the new text passes the truth check against `record.md`. It writes `deliverables/linkedin.json`, which
`push/sync.py` sends; the client sees both scores. Steps: `CLAUDE.md`, "LinkedIn optimisation".

## Never do
- Never apply to a role that `apply.py list` does not show as READY.
- Software never uses LinkedIn Easy Apply, Indeed Apply, Glassdoor apply or any job board's automated apply (their terms forbid it), and never auto-applies anywhere.
- Job-board roles (route `job-board`): a team member signs in by hand to the customer's own job account, with the password from the audited vault reveal (Connections in Operations). Software never signs in, never creates accounts and never types passwords or codes.
- Never solve CAPTCHAs, type one-time codes or passwords, or accept a declaration the client has not given in writing.
- Never put a fact on a CV that is not in `record.md`. Never put permission, visa, nationality or date of birth on a CV.
- Never judge a client's immigration position. We copy what they declare and flag JD wording for a human.
- Never email or message employers as the client.
- Never send email: GradHarbour sends the weekly emails to clients; `weekly.py` only writes files.
- Never commit real client folders, sync logs or agent keys (`.gitignore` keeps only `clients/demo-*`; keys live outside every repo).

## Layout
`applydesk/` shared code (`vendor/` = reused tools with provenance headers) · `clients/` one folder per client ·
`linkedin.py` LinkedIn score and deliverable ·
`push/` `sync.py` + `AGENT-LINK.md` (agent set-up and routine; server contract: `../docs/AGENT-LINK.md`) ·
`prompts/resume_prompt_v5.md` · `tests/`.
