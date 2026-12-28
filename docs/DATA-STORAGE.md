# Where data lives

One rule: code and docs live in this repo; customer data lives on the website (Cloudflare) and on the agent computer
that works for that customer; keys live in secret settings or in one file per computer. Nothing else is stored
anywhere else.

## Classes

| Class | What it is | Allowed places |
|---|---|---|
| **Code** | Website code, ApplyJet code, tests, docs, the demo client | This repo (GitHub, private) |
| **Customer** | Anything about a real person: CVs, profile, answers, job lists, applications, emails, sign-ins | The website's database and file store; the ApplyJet computer that works for them |
| **Secret** | Agent keys, API keys, passwords, tokens | Cloudflare secret settings; `%USERPROFILE%\.gradharbour\` on each agent computer; only the "Scrape Studio only" key also in the data volume of Scrape Studio at Railway (EU West), which made it |

Customer and Secret data never go in git, in a chat, in an email to the team or in a shared drive.

## What lives where

| Data | Class | Where | Who can read it |
|---|---|---|---|
| Website code, `server/`, `dist/`, `docs/` | Code | This repo | Team with repo access |
| ApplyJet code and its demo client: `applyjet/` | Code (made-up people only) | This repo | Team with repo access |
| Accounts, profiles, services, matches, applications, statuses, activity log | Customer | Cloudflare D1 database `DB` | The customer (their own), owners and admins in Operations, ApplyJet agents (by candidate id and email) |
| Uploaded and tailored CVs (PDF) | Customer | Cloudflare R2 bucket `gradharbour-uploads` | Same as above; downloads are attachments, never public links |
| ApplyJet's client folders and database | Customer | Only on the agent computer, outside the repo, where `APPLYJET_CLIENTS` and `APPLYJET_DB` point (`docs/APPLYJET.md`) | The team member at that computer |
| A customer's signed-in browser (LinkedIn, Indeed, Gmail and others, with the passwords that a person let Chrome save) | Customer, secret | Only on the computer where a person signed in: `people/` in the program's folder, a folder for each customer whose name says nothing ([APPLYJET-WINDOW.md](APPLYJET-WINDOW.md)) | That computer's user. Deleted 14 days after the customer is off the list, by a button, and with the program |
| ApplyJet agent key (`gha_` + 43 characters) | Secret | `%USERPROFILE%\.gradharbour\agent.env`, or `agents\<name>.env` for several agents on one computer | That computer's user. The website keeps only a hash |
| Website secrets and settings (mail, Google, Resend, owner emails) | Secret | Cloudflare secrets and variables | Owners with Cloudflare access |

## Guards

- `.gitignore` (root and `applyjet/.gitignore`) ignores every client folder except `clients/demo-*`, and every `*.env` file. It also ignores
  all of `apply-desk/`: the folder left the repository, and a team computer may still hold customer files in it.
- `server/check-apply-desk-data.mjs` runs in GitHub with the other checks. It fails when git tracks a real client
  folder, demo sync output or CV files, an env file, any text containing an agent key, or a demo client with a real
  email domain, and in `applyjet/` also a profile, data, CVs or a database outside `clients/`. It reads only what git tracks, so it passes on a computer whose `clients/` holds real folders.
- `.github/workflows/applyjet.yml` runs ApplyJet's tests.

## Running ApplyJet on a new computer

`docs/APPLYJET.md`, "Start it". An owner makes one key per computer in **Operations > Team > Keys for ApplyJet and Scrape Studio**.

## Known gap

A client folder cannot yet be rebuilt from the website on a new computer. The website has the person's profile,
preferences, matches, CVs sent and approvals (`GET /api/agent/people/:candidateId`), but `record.md`,
`base_resume.md`, `answers.md` and each job's JD and brief exist only on the computer that made them. Until a
download step is built, move a client to another computer by copying their folder directly (never through git,
chat or email), or start the folder again with `new_client.py`.
