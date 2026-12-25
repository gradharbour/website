# GradHarbour

## Start here

New to the project? Read these in order:

1. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): what the system is, how a request flows, roles, settings, release rules.
2. [docs/DATA-MODEL.md](docs/DATA-MODEL.md): every database table, file and key, and how data is deleted.
3. [docs/WORKFLOWS.md](docs/WORKFLOWS.md): the step-by-step flows with route and code names.
4. [docs/superpowers/HANDOFF-apply-desk-autopilot.md](docs/superpowers/HANDOFF-apply-desk-autopilot.md): what is live and what is only on the autopilot branch.
5. [docs/superpowers/TESTING-GUIDE-apply-desk.md](docs/superpowers/TESTING-GUIDE-apply-desk.md): how to test Apply Desk locally.

The paragraph below about Sites sign-in is older. Production sign-in is Google or email and password (see section 5.2 of the architecture doc).

The site provides a private candidate workspace and staff dashboard. The homepage, CV checker and illustrative dashboard assets live in `dist/`. Run `node server/build.mjs` to build the self-contained Sites Worker at `dist/server/index.js`. This file is generated; make source changes in `server/` and `dist/`. `docs/HOSTING.md` covers the Cloudflare site and moving to another host. `docs/CRM.md` covers Operations, the team's CRM, and `docs/BOOKINGS.md` covers call bookings.

`apply-desk/` is Apply Desk, the team's Claude Code toolkit for doing job applications for customers (`apply-desk/README.md`). `docs/DATA-STORAGE.md` says where every kind of data lives: code here, customer data only on the website and the agent computer, keys only in secret settings.

`applyjet/` is the next tool for the same work, GradHarbour's copy of ApplyJet. It is here with its tests and not in use yet (`docs/APPLYJET.md`).

The hosted Worker uses Sites sign-in and requires the dispatch-owned `oai-authenticated-user-id` and `oai-authenticated-user-email` headers on account routes. Set the runtime secret `HIREBRIDGE_STAFF_EMAILS` to a comma-separated list of approved staff email addresses. Staff access is denied if that setting is empty. The public preview is separate from candidate portal sign-in and founder permissions. See docs/RELEASE.md for launch configuration.

D1 binding `DB` stores profiles, CV metadata, matches, decisions, applications, signup records, and portal support messages. The SQL in `drizzle/` is applied before serving traffic. R2 binding `BUCKET` stores PDFs privately. Only a candidate and authorized staff can download the candidate's current CV through the Worker. The app accepts a single current PDF of up to 5 MB, and successful replacements remove access to the prior copy. Staff can retry interrupted storage cleanup with an authenticated POST to `/api/staff/cv-cleanup`.

Our team decides which roles to apply for, within the job titles, places and other preferences the customer set. A named team member checks each role and its tailored CV before it goes out, and the customer can stop an application before it is sent. The Apply queue marks an application as sent only with proof: a confirmation number or the confirmation screen. The weekly and the monthly report count actual database records, a week from Monday at midnight Irish time and a month from the 1st at midnight Irish time. The customer finds every report in their dashboard and gets it by email.
