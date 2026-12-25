# Where data lives

One rule: code and docs live in this repo; customer data lives on the website (Cloudflare) and on the agent computer
that works for that customer; keys live in secret settings or in one file per computer. Nothing else is stored
anywhere else.

## Classes

| Class | What it is | Allowed places |
|---|---|---|
| **Code** | Website code, Apply Desk code, tests, docs, the demo client | This repo (GitHub, private) |
| **Customer** | Anything about a real person: CVs, profile, answers, job lists, applications, emails, sign-ins | The website's database and file store; the Apply Desk computer that works for them |
| **Secret** | Agent keys, API keys, passwords, tokens | Cloudflare secret settings; `%USERPROFILE%\.gradharbour\` on each agent computer; only the "Scrape Studio only" key also in the data volume of Scrape Studio at Railway (EU West), which made it |

Customer and Secret data never go in git, in a chat, in an email to the team or in a shared drive.

## What lives where

| Data | Class | Where | Who can read it |
|---|---|---|---|
| Website code, `server/`, `dist/`, `docs/` | Code | This repo | Team with repo access |
| Apply Desk code: `apply-desk/` (scripts, `applydesk/`, `prompts/`, `tests/`) | Code | This repo | Team with repo access |
| Demo client `apply-desk/clients/demo-*` | Code (made-up person, `example.test` emails) | This repo | Team with repo access |
| ApplyJet code and its demo client: `applyjet/` | Code (made-up people only) | This repo | Team with repo access |
| Accounts, profiles, services, matches, applications, statuses, activity log | Customer | Cloudflare D1 database `DB` | The customer (their own), owners and admins in Operations, Apply Desk agents (by candidate id and email) |
| Uploaded and tailored CVs (PDF) | Customer | Cloudflare R2 bucket `gradharbour-uploads` | Same as above; downloads are attachments, never public links |
| Real client folders `apply-desk/clients/<client-id>/`: `profile.md`, `record.md`, `base_resume.md`, `answers.md`, `status.csv`, `shortlist.csv`, `jobs/`, `linkedin/`, `deliverables/` | Customer | Only on the agent computer that works for that client, inside its `apply-desk/clients/` | The team member at that computer |
| ApplyJet's client folders and database | Customer | Only on the agent computer, outside the repo, where `APPLYJET_CLIENTS` and `APPLYJET_DB` point (`docs/APPLYJET.md`) | The team member at that computer |
| Sync output: `sync/`, `sync.lock`, `approvals.json`, `weekly/` | Customer | Only on that agent computer | The team member at that computer |
| Apply Desk agent key (`gha_` + 43 characters) | Secret | `%USERPROFILE%\.gradharbour\agent.env`, or `agents\<name>.env` for several agents on one computer | That computer's user. The website keeps only a hash |
| Website secrets and settings (mail, Google, Resend, owner emails) | Secret | Cloudflare secrets and variables | Owners with Cloudflare access |

## Guards

- `.gitignore` (root and `apply-desk/.gitignore`) ignores every client folder except `clients/demo-*`, the demo's sync
  output and CV files, and every `*.env` file.
- `server/check-apply-desk-data.mjs` runs in GitHub with the other checks. It fails when git tracks a real client
  folder, demo sync output or CV files, an env file, any text containing an agent key, or a demo client with a real
  email domain. The same for `applyjet/`, and there also a profile, data, CVs or a database outside `clients/`. It reads only what git tracks, so it passes on a computer whose `clients/` holds real folders.
- The `apply-desk` job in `.github/workflows/checks.yml` runs Apply Desk's tests on every pull request.
- Apply Desk refuses a key stored inside its own folder (`applydesk/link.py`).

## Running Apply Desk on a new computer

1. Clone this repo (team members with access), then `cd apply-desk`.
2. `pip install -r requirements.txt`. Install LibreOffice for PDF CVs (without it you get DOCX only).
3. An owner creates a key in **Operations > Team > Apply Desk agents**, one per computer. Save it in
   `%USERPROFILE%\.gradharbour\agent.env` as `GRADHARBOUR_AGENT_KEY=gha_...` (`apply-desk/push/AGENT-LINK.md`).
4. Open `apply-desk/` in Claude Code. `CLAUDE.md` there is the playbook.

## Known gap

A client folder cannot yet be rebuilt from the website on a new computer. The website has the person's profile,
preferences, matches, CVs sent and approvals (`GET /api/agent/people/:candidateId`), but `record.md`,
`base_resume.md`, `answers.md` and each job's JD and brief exist only on the computer that made them. Until a
download step is built, move a client to another computer by copying their folder directly (never through git,
chat or email), or start the folder again with `new_client.py`.
