# GradHarbour architecture

This is the map of the whole system for a new contributor. Read it first, then [WORKFLOWS.md](WORKFLOWS.md). What the database and the file store hold stands in [DATA-MAP.md](DATA-MAP.md), and how it hangs together in [DATA-MODEL.md](DATA-MODEL.md).

Every statement here comes from the code or from the existing docs in this repository. Where the code or the docs do not settle a point, the text says "unclear". Nothing here contains a key, a token or customer data.

State on the day this was written: 15 December 2026, branch `apply-desk-autopilot-design`. The live site runs `main` at commit `add5ba4` (PR 46). Some things described here exist only on the branch. They are marked "on the branch, not live".

Update of 23 December 2026: that branch was merged into `main` after this was written, so "on the branch, not live" is history here. Sections 1, 2, 6, 7 and 8 now give today's facts for the crons, the bindings, the submissions switch, backups and the public wording rule. Section 10 is kept as the record of 15 December.

Related documents:

| Topic | Document |
| --- | --- |
| Rules for every contributor | [AGENTS.md](../AGENTS.md) |
| Project background and progress | [PROJECT_CONTEXT.md](../PROJECT_CONTEXT.md), [PROGRESS.md](../PROGRESS.md), [QA_TEST_PLAN.md](../QA_TEST_PLAN.md) |
| Hosting, secrets, moving host | [HOSTING.md](HOSTING.md) |
| Release, rollback | [RELEASE.md](RELEASE.md) |
| Security | [SECURITY.md](SECURITY.md) |
| What is stored: every table, column, file and setting | [DATA-MAP.md](DATA-MAP.md) |
| How the data hangs together, changing the database, export and deletion | [DATA-MODEL.md](DATA-MODEL.md) |
| Where data lives | [DATA-STORAGE.md](DATA-STORAGE.md) |
| Operations (CRM, team screens, automations) | [CRM.md](CRM.md), [OPERATIONS.md](OPERATIONS.md), [BOOKINGS.md](BOOKINGS.md), [FUNNEL.md](FUNNEL.md), [WHATSAPP.md](WHATSAPP.md) |
| Application engine and agent link | [APPLICATION-SERVICE.md](APPLICATION-SERVICE.md), [AGENT-LINK.md](AGENT-LINK.md) |
| ApplyJet autopilot | [superpowers/TESTING-GUIDE-apply-desk.md](superpowers/TESTING-GUIDE-apply-desk.md), [APPLYDESK-CLOUD.md](APPLYDESK-CLOUD.md) |

## 1. What GradHarbour is

GradHarbour is a done-for-you job application service for job seekers in every country. One Cloudflare Worker serves the public website (fit check, CV checker, call booking, pricing pages), the customer dashboard (`/dashboard`) and the team's Operations screens (`/staff`). The team does the work for each customer: it finds roles, tailors the CV, applies, tracks replies and reports weekly. The Worker keeps everything in one D1 database and one R2 bucket. ApplyJet (`applyjet/`), Python tools and Claude Code agents, runs on a team computer or in a cloud routine and talks to the Worker over a key-protected "agent link".

Who uses it:

| Who | How they sign in | What they can reach |
| --- | --- | --- |
| Public visitor | Not signed in | Marketing pages, fit check, CV checker, call booking, contact and early-access forms |
| Customer | Google sign-in, or email and password | `/dashboard` and the customer API (`/api/...` outside `/api/staff`) for their own record only |
| Staff: owner | Google sign-in; address listed in `GRADHARBOUR_OWNER_EMAIL` | All of `/staff`, including team access, deletion, engine switches, settings, export |
| Staff: admin | Google sign-in; row in `booking_access` with role `admin` | Operations and the Apply queue, but not team access, deletion, engine switches, settings or export |
| Staff: applications | Google sign-in; row in `booking_access` with role `bookings` and access `applications` | The Apply queue for the roles they have or may take, and their own tasks |
| Staff: bookings | Google sign-in; row in `booking_access` with role `bookings` | Bookings, messages, service view and their own tasks |
| Agent | Bearer key `gha_...` (only its SHA-256 is stored) | `/api/agent/*` only |
| Company scripts | Shared keys (`GRADHARBOUR_BRIDGE_KEY`, `GRADHARBOUR_BOOKING_MAIL_KEY`, `GRADHARBOUR_FEED_KEY`, `GRADHARBOUR_SERVICE_RUN_KEY`, `GRADHARBOUR_HEALTH_KEY`) | One route family each |

Hard rules that shape the design (from `AGENTS.md`, `docs/RELEASE.md`, `docs/SECURITY.md`):

- Real submissions to employers are off since 22 December 2026: `GRADHARBOUR_SUBMISSIONS_ENABLED` is `false` in `wrangler.jsonc` (it was on from 15 December). Turning it on needs a founder's written OK, and each send then still needs its own gate: the owner's cloud applying switch and, for a cloud session, a named person's **Approve and submit**.
- Software never solves a CAPTCHA and never presses a final Submit unaided. A person does those steps. No AI and no agent gets or types a password. The ApplyJet window on a computer of the team signs in on career pages, makes accounts there and puts in the code that such a page sends by email, only for a customer for whom an owner switched it on ([PASSWORDS.md](PASSWORDS.md)); without that a person does it. On the job sites and at Google it is always a person. The cloud apply session on a LinkedIn or Indeed role pauses for sign-in and a person signs in inside the live view (see WORKFLOWS (e)).
- Public wording never says applications are automated, and prices stay off the site.

## 2. System diagram

```mermaid
flowchart LR
  subgraph Browser["Browser"]
    Pages["dist/ pages and scripts"]
  end
  subgraph CF["Cloudflare, one Worker named www"]
    Worker["dist/server/index.js, built from server/*.mjs"]
    D1[("D1 DB gradharbour")]
    R2[("R2 BUCKET gradharbour-uploads")]
    R2B[("R2 BACKUPS gradharbour-backups")]
    ASSETS["ASSETS binding, big files"]
    RL["Rate limit bindings"]
    CRON["Cron triggers"]
    MAILIN["Email Routing to Worker email handler"]
  end
  subgraph Google["Company Google account"]
    GAS["Apps Scripts: crm-bridge, booking-mail, login-mail"]
    CAL["Calendar and Meet"]
    SHEET["Sheet and Gmail reply tracking"]
  end
  GSI["Google sign-in OIDC"]
  GMB["Customer Gmail, job mailbox OAuth"]
  RESEND["Resend"]
  WA["Meta WhatsApp Cloud API"]
  ANTH["Anthropic API, WhatsApp AI answers, optional"]
  subgraph Team["Team computer or Claude Code cloud routine"]
    AD["applyjet/ Python tools and agents"]
  end
  BROWSERPROV["Cloudflare Browser Run, binding BROWSER"]

  Pages -->|"fetch /api/*"| Worker
  Worker --> D1
  Worker --> R2
  Worker -->|"daily backup"| R2B
  Worker --> ASSETS
  Worker --> RL
  CRON --> Worker
  MAILIN --> Worker
  Worker <-->|"/api/bridge/*, bridge key"| GAS
  GAS --> CAL
  GAS --> SHEET
  Worker <-->|"/api/booking-mail/*"| GAS
  Worker -->|"login code mail"| GAS
  Worker -->|"mail"| RESEND
  Worker <-->|"login redirect and callback"| GSI
  Worker <-->|"read job mail"| GMB
  WA <-->|"/api/whatsapp/webhook, signed"| Worker
  Worker --> ANTH
  AD <-->|"/api/agent/*, key gha_"| Worker
  Worker <-->|"cloud apply session"| BROWSERPROV
```

Notes on the diagram:

- The Worker is the only server. There is no separate backend, queue or container.
- No KV namespace is bound. Portal log-in codes are read from the customer's connected job mailbox when a team member asks for one, and are stored nowhere (23 December 2026). The namespace `APPLYDESK_CODES` still exists in Cloudflare, empty and unused.
- The files that only `/staff` loads are served to the team only (`teamFile` in `server/worker.mjs`; the build marks them). Everybody else gets the "page not found" answer (`docs/SECURITY.md`).
- `MAIL` (Cloudflare `send_email`) is an optional binding. Outbound mail normally goes through Resend or the Gmail Apps Scripts.
- Cloud apply (`server/applydesk-cloud.mjs`) opens its browser through the `BROWSER` binding, Cloudflare Browser Run (`server/applydesk-browser.mjs`, `docs/APPLYDESK-CLOUD.md`): 10 browser minutes a day on the Free plan. `APPLYDESK_BROWSER` replaces it with another provider object; the checks use that.
- The older hosted pilot setup (`operations/`, the `GRADHARBOUR_MODE=pilot` switches and the old ChatGPT Sites host `hirebridge-ireland.akshaykumardbs1.chatgpt.site`, which the Worker redirects with 301 or 410) is legacy. Whether the pilot host is still reachable is unclear.

## 3. Repository layout

| Path | What it holds |
| --- | --- |
| `dist/` | Browser files, served as they are: the HTML pages with their JS and CSS. Customer side (`dashboard.html`): `portal.js` starts the page and moves between the tabs, `customer-kit.js` has what the tabs share (one read per part of the page, kept for all of them), and each tab has its own file: `customer-home.js` (Overview), `customer-jobs.js` with `customer-job.js` (Jobs: the list, and the sheet of one application with an address of its own, `#applications?job=<id>`), `customer-reports.js`, `customer-details.js` and `customer-support.js`; the look is in `customer-page.css`, and `glass.css` comes last. Two files are for both sides and name no tool of the team: `timeline.js` with `timeline.css` draws every history and the strip of steps, and `cv-pages.js` draws the pages of a CV. Staff side: `staff.js` loads `staff-views.js`, `staff-agents.js`, `staff-jobs-found.js` (the frame of Jobs found) with `staff-jobs-search.js` (the job search itself, without a page), `staff-jobs-board.js` (its page), `staff-jobs-rows.js`, `staff-jobs-one.js` (the opened job), `staff-jobs-fits.js` (the jobs for one customer), `staff-jobs-people.js` (HR emails), `staff-jobs-ask.js` (requests), `staff-jobs-keep.js` (what is read and kept), `staff-jobs-employers.js` and `staff-filter-row.js` (a row of filters, for any page), `staff-apply-queue.js` (and `staff-apply-queue-rules.js`), `staff-crm.js`, `staff-contacts.js`, `staff-tasks.js`, `staff-my-work.js` (My work, the first page), `staff-give.js` (who has something, and the one menu that gives it), `staff-team-work.js` (the Team view), `staff-share-out.js` (sharing out), `staff-see-as.js` (an owner looks at the pages with a smaller access), `staff-work-settings.js` (days away and the other settings of one teammate, and the question before somebody leaves), `staff-settings.js`, `staff-canvas.js`, `staff-workflow.js`, `staff-automations.js`, `staff-customers.js` (the Customers page), `staff-access.js` (the paid services of every customer, on that page), `staff-funnel.js`, `staff-whatsapp.js`, `staff-export.js`, `staff-command.js`, `staff-cv-view.js`, `staff-scores.js` (what a CV's score means), `staff-charts.js` with `staff-charts.css` (every graph of the team), `staff-help.js` (the texts behind each small "?"). The team's page and the customer's page both load `live.js` (section 5.5). One customer opens in one window over whatever screen is open: `staff-customer-window.js`, with a file for each tab (`staff-customer-overview.js`, `-jobs.js`, `-setup.js` for Details, `-services.js`, `-cvs.js`, `-mail.js`, `-account.js`) and `staff-customer-kit.js` for what the page and the tabs share. `staff-pick.js` is the drop-down with a search that the team's forms share, and `staff-lists.js` holds its suggestions; the look is in `staff-customers.css`, and of My work and the give menu in `staff-work.css`. Public pages load `site-v3.js`, `funnel-config.js`, `public-settings.js`, `book-call.js`, `fit-check.js`, `cv-lead.js`, `pricing.js`, `login.js`. `dist/server/` is generated and git-ignored. |
| `server/` | The Worker source, 52 `.mjs` modules plus `build.mjs`. Grouped below. |
| `drizzle/` | D1 migrations `0000` to `0034`, add-only. |
| `applyjet/` | ApplyJet: the team's Python tools and Claude Code agents. See section 3.2 and [APPLYJET.md](APPLYJET.md). |
| `applyjet/` | GradHarbour's copy of ApplyJet, tools and agent guides that prepare applications and never send one. Not in use by the website yet. `scripts/update-applyjet.py` brings in a later version. See `docs/APPLYJET.md`. |
| `docs/` | Operating docs. `docs/superpowers/` holds the designs that the code names, and the TESTING-GUIDE. `docs/*.gs` are Google Apps Scripts (see section 9). |
| `scripts/` | `run-checks.sh` (every check, here and in CI) and two small queue tests. `_live-test.mjs` is a live-site test helper. |
| `.github/` | `workflows/checks.yml` and `workflows/applyjet.yml` (CI), `CODEOWNERS` (both founders), `dependabot.yml`. |
| `operations/` | Pilot-era files: `ireland-pilot.gs`, `ireland-pilot-cloudflare.gs`, `pilot-scheduler.mjs`, `pilot-schema.sql`, `cloudflare-test-wrapper.mjs`, `cloudflare-static/`. Legacy pilot tooling; its production relevance is unclear. |
| Root files | `AGENTS.md`, `CLAUDE.md` (one line: `@AGENTS.md`), `README.md`, `PROJECT_CONTEXT.md`, `PROGRESS.md`, `QA_TEST_PLAN.md`, `wrangler.jsonc`, `.nvmrc` (Node 24). `.dev.vars` is local and git-ignored. |

Note: older notes mention `server/index.mjs`. It does not exist. The entry point is `server/worker.mjs`.

Note: the public pictures in `dist/` are finished files. No script makes them: `tools/make-public-assets.py` was removed on 23 December 2026, because it still drew the old teal logo, the old dashboard and a share image that said "You approve every application". A new logo replaces `logo.png`, `logo-76.png`, `favicon.svg`, `favicon-32.png`, `favicon-192.png`, `favicon-512.png`, `apple-touch-icon.png` and `og-image.png` together (`server/check-public-look.mjs` looks at their colour). The words on `og-image.png` are part of the picture, so read it again whenever the wording of the site changes.

### 3.1 `server/` by area

There are no `import` statements and no npm packages. `server/build.mjs` concatenates the modules in a fixed order into one scope and writes `dist/server/index.js`. A new module must be added to the order list in `build.mjs`. Files named `check-*.mjs` are tests and are not part of the Worker.

| Area | Modules |
| --- | --- |
| Entry, routing, security | `worker.mjs` (routing, `fetch`, `email`, `scheduled`), `common.mjs` (database helpers, `checkOrigin`, `getUser`, owner check), `services.mjs` (the one list of services), `facts.mjs` (customer facts that live in code, and their hash on `/api/version`), `copy-rules.mjs` (what public copy may not say, and the patterns for typed-in facts), `security.mjs` (headers, rate limit, CSP report), `stage-access.mjs` (optional pre-launch gate), `build.mjs` |
| Sign-in | `account-auth.mjs` (Google), `account-email.mjs` (email and password accounts) |
| Customer record | `candidates.mjs` (profile, matches, decisions, support), `cvs.mjs`, `search-preferences.mjs`, `customer-links.mjs`, `customer-setup.mjs`, `customer-services.mjs`, `customer-board.mjs` (the numbers of the team's dashboards, for one customer and for all), `role-lists.mjs` (applications from before as a list, and the search for roles and employers), `customer-file.mjs`, `customer-dashboard.mjs` (everything the customer's page reads and saves, and the list of its older addresses, which answer 410), `customer-reports.mjs`, `customer-view.mjs` (the customer's own dashboard, read only, for owners and admins), `service-access.mjs`, `form-details.mjs`, `details-checklist.mjs` (on the branch past Task 16: see section 10), `tracking.mjs`, `support-history.mjs` |
| Staff | `staff.mjs` (roles, `staffNeed`, `staffRoute`), `team-email.mjs` (an update to the team by email), `activity.mjs` (audit log), `crm.mjs`, `crm-booking.mjs`, `crm-records.mjs`, `crm-tasks.mjs`, `crm-export.mjs`, `mail.mjs`, `workflow.mjs`, `automations.mjs`, `knowledge.mjs`, `knowledge-seed.mjs` |
| Public funnel | `public.mjs` (early access, contact, daily cleanup), `funnel.mjs`, `funnel-growth.mjs`, `funnel-emails.mjs` (templates, not wired to a sender) |
| Application engine (older path) | `application-service.mjs`, `application-jobs.mjs`, `application-admin.mjs` (also customer export and deletion), `accounts.mjs` (accounts that never had a service: kept, churned or deleted by the team, left or deleted by the person), `forget.mjs` (what deleting a customer and Erase in Contacts share: what is this person's, and what stays because it may be somebody else's), `job-mailbox.mjs`, `job-messages.mjs`, `job-updates.mjs`, `public-job-sources.mjs` |
| Pilot controls (older path) | `pilot-availability.mjs`, `pilot-controlled.mjs`, `pilot-identity.mjs`, `pilot-notices.mjs`, `pilot-operations.mjs` |
| Agent link | `agents.mjs`, `engine-link.mjs` (beats, orders, evaluations, facts), `engine-settings.mjs` (the one list of settings), `engine-staff.mjs` (Control, the team's side), `engine-papers.mjs` (orders that say more than a note, and their answers), `interview-pages.mjs` (the page to prepare an interview), `live.mjs`, `cv-panel.mjs`, `cv-papers.mjs` (what stands beside a CV: [AGENT-LINK.md](AGENT-LINK.md), The window of a CV), `cv-layout.mjs` (the window Layout: what may be chosen, the four downloads, the new version), `cv-files.mjs` (writes a CV as Word, HTML and LaTeX and prints the PDF with the site's browser), `job-fits.mjs` `team-work.mjs` and `apply-level.mjs` (small parts that later pages build on), `applydesk-contacts.mjs` (hiring contacts), `scrape-studio.mjs` (the list of jobs found, and the team's requests), `job-list.mjs` (the job search), and `studio-*.mjs` with `job-places.mjs` (Scrape Studio, which reads employers' own job lists: [SCRAPE-STUDIO.md](SCRAPE-STUDIO.md)) |
| Job sites, and which of them are by hand | `job-boards.mjs`. With `applydesk-browser.mjs` and the rules of `applydesk-forms.mjs` it is also the form filler of the ApplyJet window on the team's computers ([APPLYJET-WINDOW.md](APPLYJET-WINDOW.md)) |
| ApplyJet autopilot | `applydesk-autopilot.mjs` (live), `applydesk-vault.mjs` (live; the log-ins of the customers) with `window-login.mjs` (what a computer of the team gets of them: [PASSWORDS.md](PASSWORDS.md)), `applydesk-connections.mjs` (on the branch, not live), `applydesk-cloud.mjs` (on the branch, not live), `support-inbox.mjs` (on the branch, not live), `details-checklist.mjs` (on the branch, not live) |
| WhatsApp | `whatsapp.mjs` |
| Tests | 33 `check-*.mjs` scripts |

### 3.2 `applyjet/`

| Path | Role |
| --- | --- |
| `tools/`, `gradharbour/` | The tools: find roles, write and check CVs, talk to the Worker's agent link. `gradharbour/` is our own part |
| `gradharbour/rules/` | The rules for people and agents: `RUN.md` (the hour of work), `PLAYBOOK.md`, `CV-RULES.md`, `COMPANY.md` |
| `gradharbour/upstream/` | Where the folder comes from and how a later version comes in (`README.md` there). Files that came from the tool's own repository are never edited by hand |
| `tests/` | Its tests |
| `clients/demo-*` | The only tracked client folders (made-up people). Real customer folders and keys are git-ignored and guarded by `server/check-apply-desk-data.mjs`. |

Customer data and keys never go into the repository. The agent key sits on the agent computer in `%USERPROFILE%\.gradharbour\agent.env` or `agents\<name>.env` (`docs/AGENT-LINK.md`).

In names of files, tables, columns, API paths, action codes, CSS classes and settings, `applydesk` means the queue of applications. It stays, because live data and the tools use it.

## 4. Build, run and test

| Task | Command | Notes |
| --- | --- | --- |
| Build the Worker | `node server/build.mjs` | Writes `dist/server/index.js` and `SITE_BUILD` (git commit and dirty flag, served at `/api/version`). Node 24 (`.nvmrc`). |
| Split build for Cloudflare | `node server/build.mjs --external-assets=dist/server/public --site-origin=https://gradharbour.com` | Files of 100 KB or more, and binaries, go to the `ASSETS` binding. Pages stay in the Worker. `check-static-assets.mjs` enforces the Free-plan limit of 3 MiB compressed. |
| Run every check | `sh scripts/run-checks.sh .` | CI starts the same file. Prints PASS or FAIL per check, and the failed ones at the end. |
| Run a check as on another day | `AT=2027-10-31T00:30:00Z NODE_OPTIONS="--import ./scripts/d1-limits.mjs --import ./scripts/at.mjs" node server/check-….mjs` | Moves the clock of the check and of its pages. The clock of the database (`strftime('now')`) stays, so a check that asks it for "now" can not be moved this way. |
| Read the code for mistakes | `sh scripts/check-code.sh .` | A name that does not exist, a value nobody uses, a comparison that is always true: a few seconds, nothing is started. Rules in `.oxlintrc.json`, and in `scripts/code-rules-worker.json` for the built Worker, because the files of `server/` share one scope. The reader is Oxlint in a fixed version; `npx` fetches it, and it is never part of the site. |
| One check | `node server/check-staff-roles.mjs` (any `check-*.mjs`) | Each is a plain Node script. |
| ApplyJet tests | `applyjet/gradharbour/upstream/README.md`, "Tests" | |
| Local development | See `docs/superpowers/TESTING-GUIDE-apply-desk.md` | Local D1, fictional customers, mocked providers. Test sign-in mode `GRADHARBOUR_ACCOUNT_SIGN_IN=headers` reads two request headers (section 5.2). Local secrets go in `.dev.vars` (git-ignored). |

CI (`.github/workflows/checks.yml`, actions pinned to commit SHAs):

| Job | Does |
| --- | --- |
| `build` | First `sh scripts/check-code.sh .`, then `sh scripts/run-checks.sh .`: `node --check` on every script, `node server/build.mjs`, then every `server/check-*.mjs`. Three computers share the checks (`PART=1/3`). A new check needs no line anywhere |

**CodeRabbit** reads a pull request like a second developer and writes on the line what is wrong. `.coderabbit.yaml` holds our rules for it. It needs its app on GitHub, which only the owner of the repository can install ([app.coderabbit.ai/login](https://app.coderabbit.ai/login), "Only select repositories": this one). It is free for a public repository, about one review an hour; there it starts when somebody writes `@coderabbitai review` in the pull request. For a private repository on a personal account it has a free monthly credit that covers the changes of one developer. What it says is advice: check it, repair what is true, and answer what is not.

`.github/workflows/applyjet.yml` runs the tests of `applyjet/`. It runs only when `applyjet/`, `server/`, the update script or that file changed.

## 5. Request lifecycle

Everything is in `server/worker.mjs`.

### 5.1 Routing order

```mermaid
flowchart TD
  A["Request"] --> B["site.answer"]
  B --> B1["securityBadAddress, securityHttpsRedirect, siteAddressRedirect"]
  B1 --> B2["security.txt, stageAccess gate"]
  B2 --> C{"Path"}
  C -->|"/auth/* and /api/auth/sign-out"| D["accountAuthRoute"]
  C -->|"/api/*"| E["api()"]
  C -->|"/dashboard or /staff"| F["Needs a session, else redirect to /login"]
  C -->|"other"| G["Static file from dist"]
  E --> E1["securityRateLimit"]
  E1 --> E2["Open routes: CSP report, WhatsApp webhook, site-info, version, bridge, feed, booking-mail, public forms, background, agent"]
  E2 --> E3["checkOrigin for POST, PUT, PATCH, DELETE"]
  E3 --> E4["user = canonicalUser(accountUser(...))"]
  E4 --> E5{"Path"}
  E5 -->|"/api/session"| S["Role and can list"]
  E5 -->|"/api/staff/*"| T["operationsRole, staffNeed, roleCan, staffRoute"]
  E5 -->|"other"| U["candidateRoute, customer routes"]
  T --> Z["securityHeaders on every response"]
  U --> Z
```

Details, in the order the code runs them:

1. `site.answer` first rejects bad addresses (`securityBadAddress`), redirects HTTP to HTTPS (`securityHttpsRedirect`) and handles host redirects (`siteAddressRedirect`: the old pilot host gets 301 or 410, and `www.` and `workers.dev` addresses redirect to the main origin). Then it serves `security.txt` (expires 30 Nov 2027) and applies the optional `stageAccess` gate (`GRADHARBOUR_STAGE_ACCESS_REQUIRED`, `GRADHARBOUR_STAGE_ACCESS_KEY`).
2. Account routes: `/auth/sign-in`, `/auth/google/callback`, `/api/auth/sign-out`, `/auth/email/create`, `/auth/email/reset`, `/auth/email/finish`, `/auth/email/sign-in` go to `accountAuthRoute`.
3. `/api/*` goes to `api()`. First `securityRateLimit`. Then, in this order, routes that need no user session:
   - CSP report path.
   - `/api/whatsapp/webhook`: checked with Meta's signature (`WHATSAPP_APP_SECRET`). It sends no Origin.
   - `/api/telegram/webhook`: what the team writes to the bot for alerts, checked with the word that Telegram sends along (`telegram.mjs`).
   - `checkOrigin` for every method except GET and HEAD.
   - `/api/site-info`, `/api/version`.
   - `/api/booking-mail/*` (key `GRADHARBOUR_BOOKING_MAIL_KEY`).
   - `/api/bridge/*` (key `GRADHARBOUR_BRIDGE_KEY`).
   - `/api/feed/*` (key `GRADHARBOUR_FEED_KEY`).
   - Public forms: `/api/signup`, `/api/contact`, `/api/book`, `/api/fit-check`, `/api/cv-check-lead`, `/api/funnel-event`, `/api/intro-call*`. Each accepted submission adds an activity row without copying the form text.
   - Collect-login (ApplyJet Connections, on the branch): `POST /api/collect-login/check` and `POST /api/collect-login`, plus the page `/collect-login` (`no-store`, `noindex`). The one-use token is the only key; 10 tries per 15 minutes per address, and the `RATE_LIMIT_FORMS` binding. The customer's own page has no list of these accounts.
   - `/api/background/health` (key `GRADHARBOUR_HEALTH_KEY`) and `/api/background/application-service` (POST with Bearer `GRADHARBOUR_SERVICE_RUN_KEY`).
   - `/api/agent/*` (agent bearer key).
4. For everything else the user is resolved: `canonicalUser(accountUser(...))`. `/api/session` returns the user, role and `can` list. No user gives 401 "Sign in to continue."
5. `/api/staff/*`: `operationsRole` reads the role on every request, `staffNeed(pathname, method)` names the one permission the route needs, and `roleCan(role)` must include it. Otherwise 403. The text is "Primary owner access is required." for the needs `team`, `delete`, `service-control`, `settings`, `export` and `knowledge-publish`, and "Your team role does not include this." for the rest. Two routes run before `staffRoute`: `GET /api/staff/application-service` (`serviceOperations`) and `POST /api/staff/application-service/deletion` (`serviceApproveDeletion`), plus `.../integrations` (`jobToggle`). Everything else goes to `staffRoute` (`server/staff.mjs`), which fans out to the CRM, automations, knowledge, customer file, funnel, services, links, access, setup, autopilot, cloud, vault, details and WhatsApp routers. Each staff request is logged by `trackRequest`.
6. Customer routes go to `candidateRoute`. A retired operator (`GRADHARBOUR_RETIRED_OPERATOR_EMAILS`) is read-only, except deleting CVs and deciding matches.
7. Static pages: `/dashboard` and `/staff` need a session (otherwise redirect to `/login`). `/staff` also needs a role (otherwise `noAccessPage`, 403).
8. Every response leaves through `securityHeaders` (CSP with Trusted Types, HSTS and the rest; `check-security.mjs` tests them).

### 5.2 Authentication

| Mode | Switch | How it works |
| --- | --- | --- |
| Google direct (production) | `GRADHARBOUR_ACCOUNT_SIGN_IN=google` | OIDC with PKCE, state and nonce. Attempt stored in `account_login_attempts` (10 minutes). The ID token is verified against Google's keys. Client id and secret: `GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_ID`, `GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_SECRET`. Callback: `<origin>/auth/google/callback`. |
| Email and password | Always on, in `account-email.mjs` | 6-digit code, 10 minutes, 5 tries, PBKDF2 hash sealed with `GRADHARBOUR_PASSWORD_KEY`. Five wrong passwords pause sign-in. Code mail goes through Resend (`GRADHARBOUR_RESEND_KEY`), or the login-mail Apps Script (`GRADHARBOUR_LOGIN_MAIL_URL`, `GRADHARBOUR_LOGIN_MAIL_KEY`) when Resend is missing or fails. |
| Test headers | `GRADHARBOUR_ACCOUNT_SIGN_IN=headers` | `getUser` trusts the headers `oai-authenticated-user-id` and `oai-authenticated-user-email`. For local development and the legacy hosted platform only. `docs/HOSTING.md` says production must stay `google`. |

Cookies (all `__Host-` prefixed, so Secure and host-only):

| Cookie | Use | Life |
| --- | --- | --- |
| `__Host-gh_session` | Session. HttpOnly, SameSite=Lax. The database stores only a SHA-256 hash (`account_sessions`). | 12 hours |
| `__Host-gh_login` | Sign-in state during the Google round trip | Up to 10 minutes |
| `__Host-gh_email` | Email sign-in step | Short; exact life unclear |

`canonicalUser` (in `agents.mjs`) maps a signed-in identity to the existing `candidates.id` with the same email, so a customer set up by the team gets the same record when they first sign in. `candidates.email` is unique, case-insensitive (migration `0018`).

### 5.3 Roles, `staffNeed` and `roleCan`

`ROLE_CAN` in `server/staff.mjs`:

| Role | Permissions |
| --- | --- |
| owner | `ops`, `bookings`, `service`, `audit`, `team`, `delete`, `service-control`, `settings`, `export`, `tasks`, `tasks-all`, `service-access`, `workflow`, `knowledge`, `knowledge-publish`, `automations` |
| admin | `ops`, `bookings`, `service`, `audit`, `tasks`, `tasks-all`, `workflow`, `knowledge` |
| bookings | `bookings`, `service`, `tasks` |

`operationsRole` order: owner (email in `GRADHARBOUR_OWNER_EMAIL`, unless the account is a retired operator), then a `booking_access` row with `enabled=1` (`staffLevel`: role `admin` or `bookings`, or `applications` when the column `access` says so), then the legacy list `HIREBRIDGE_STAFF_EMAILS` (gives `bookings`).

Selected `staffNeed` mappings:

| Path | Needs |
| --- | --- |
| `/api/staff/access` | `team` |
| `/api/staff/activity` | `audit` |
| `/api/staff/agents` | GET `audit`, otherwise `team` |
| `/api/staff/application-service` | GET `service`, otherwise `service-control` |
| `/api/staff/application-service/*`, `/api/staff/cv-cleanup` | `service-control` |
| `/api/staff/apply-queue/*` | reading, take, release, move, open: `apply`; decide, decline, gone, results: `ops`. With `apply` and without `ops` the role must be in the person's scope (`applyGate`, `apply-level.mjs`) |
| a tailored CV, the timeline, advert and notes of a role | `apply`, with the same scope |
| `/api/staff/applydesk/*` | `ops`; settings change needs `settings`. The code, vault and cloud handlers decide further inside (see WORKFLOWS) |
| `/api/staff/candidates/:id/connections`, `…/collect-links`, `…/portal-accounts/:id/attention`, `…/vault` | `ops` (Connections, `applydesk-connections.mjs`; new accounts on career pages, `applydesk-vault.mjs`: the two switches only an owner) |
| `/api/staff/candidates/:id/vault/reveal` | `tasks`, and the handler decides: an owner, an admin, or who holds a role of this customer ([PASSWORDS.md](PASSWORDS.md)) |
| customer file and timeline | `audit` |
| customer services (change) | `service-access` |
| `/api/staff/workflow`, automations | `workflow` or `automations` |
| knowledge publish, archive, rollback, load starter library, copy templates, acknowledge code facts | `knowledge-publish`; other knowledge routes `knowledge` |
| `/api/staff/whatsapp/settings` | `settings`; other WhatsApp routes `bookings` |
| `/api/staff/crm/settings` | `settings`; `/api/staff/crm/export` needs `export` |
| tasks | `tasks` or `tasks-all`; delete needs `delete` |

The full list is `staffNeed` in `server/staff.mjs`. `server/check-staff-roles.mjs` and `server/check-staff-levels.mjs` (every route with every level) test it.

### 5.4 CSRF, origin and rate limits

- `checkOrigin` (`common.mjs`) applies to every method except GET and HEAD. It needs `Sec-Fetch-Site` to say same-origin and `Origin` to equal this site. A request that carries a `__Host-gh_` cookie but neither header is refused.
- `securityRateLimit` uses three Cloudflare rate limit bindings, keyed by client network: `RATE_LIMIT_SIGN_IN` 20 per 60 seconds, `RATE_LIMIT_FORMS` 20 per 60 seconds, `RATE_LIMIT_API` 300 per 60 seconds. It skips the key-protected families `/api/agent/`, `/api/booking-mail/`, `/api/background/`, `/api/bridge/` and `/api/feed/`, which have their own keys.
- Public forms also have a per-window counter in `signup_rate_limits` (15-minute windows) and a spam check described in `docs/CRM.md`.
- Keys are stored hashed and compared in constant time (`docs/SECURITY.md`).

### 5.5 How Operations opens, and how open pages keep up

- **Who is asking** is one statement: session, account and role together (`accountUser`, `check-session.mjs` compares it with the old three for every kind of person).
- **One batch per answer.** A read of Operations gathers its statements and sends them together (`readTogether`, and `gatherReads` for the routes in `READ_TOGETHER` of `worker.mjs`). Opening Operations takes 20 database calls at My work, 25 at the Overview and 23 at Control. `check-free-plan-limits.mjs` fails above 25.
- **Scripts.** `build.mjs` writes `modulepreload` lines into `staff.html` and `dashboard.html`, so the browser fetches all scripts at once. Contacts, Settings, Canvas, Workflow and Automations come when they are opened (`LATER` in `staff.js`). When one does not arrive, the screen says so and has a Try again button.
- **News.** `live.js` asks `GET /api/staff/changes?since=` (`live.mjs`) every 5 seconds while the page is used, every 15 when nobody touched it for 2 minutes, and never while it is hidden. The customer's page asks `GET /api/changes` every 10 and every 30 seconds and gets one number, made of the random code of the newest line their page shows, so it does not tell how much is done for others. The team's answers hold ids and areas, no names, and only what the role may open. They come from the activity log, so **a new action in the log needs a line in `LIVE_AREAS`** (`check-live.mjs` fails without one).
- **Screens** listen to `gh:changed` and `gh:customer-changed` and read only what changed. A person's own save is applied from its own answer. Nothing is drawn while a menu, a form, a drag or marked text is in use, also when that began after the question went out: the answer waits and is asked for again (`onNews` in `staff-desk.js`, `follow` in `portal.js`). News is told once, so a question that fails is asked again when the server is heard again. The customer's window draws its open tab again as long as nobody did anything in it; after that a line offers what is new.
- **Not in the log:** mail to support@, WhatsApp messages that arrive and the email drafts written at night. The open list of Messages and the Tasks tab are read once a minute as well.

## 6. Background work (cron and email)

`wrangler.jsonc` sets four crons and the Worker `scheduled` handler runs them (the Free plan allows 5 for the account). The Worker `email` handler is `supportInbound` (mail to `support@gradharbour.com` through Cloudflare Email Routing).

| Cron (UTC) | Runs |
| --- | --- |
| `0 8 * * *` | `publicCleanup` (old website records; [DATA-MAP.md](DATA-MAP.md) says at each table how long it is kept). On Mondays also the weekly customer reports (`customerScheduled`). |
| `0 7 * * *` | `accessScheduled`: service-access emails |
| `*/5 * * * *` | `automationTick`: the automation rules queue. It also drives ApplyJet reminders, the mail tick, vault purge and reseal, the watchdog, mailbox health, the needs-a-person digest and the cloud session sweep. From 04:05 to 05:55 UTC every second run is `accountsTurn` in its place (`server/accounts.mjs`): accounts without a service whose day has come are deleted, one each time. |
| `15 * * * *` | `opsHourly` (`server/ops-alerts.mjs`): the self-check that emails the owners about open alerts. At 03:15 UTC it first runs the daily backup, the retention limits and the deletion reminders. It sends the morning emails of the team (`workMorning`). It carries on a Monday run that has more reports to make, and from 09:00 UTC on the 1st it makes the monthly reports (`customerMonthlyDue`). |

The emails about forms and calls go out through Resend on the 5-minute job, or through the Apps Script bridge once it is connected (section 9).

## 7. Configuration

Names only. Never put a value in the repository or in chat. Secrets are set with `npx wrangler secret put <NAME>`. `wrangler.jsonc` has `keep_vars: true`, so variables set in the Cloudflare dashboard survive a deploy.

### 7.1 Variables set in `wrangler.jsonc`

| Name | Meaning |
| --- | --- |
| `GRADHARBOUR_ACCOUNT_SIGN_IN` | `google` in production. `headers` is test mode only. |
| `GRADHARBOUR_ACCOUNT_ORIGIN` | The site's public address; sign-in redirects and cookies are built from it |
| `GRADHARBOUR_SUBMISSIONS_ENABLED` | `false` since 22 December 2026. The real-submission switch. Changing it needs a founder's written OK (AGENTS.md). |
| `GRADHARBOUR_EMAIL_DNS_CHECK` | `on`: check the domain of a submitted email address |
| `GRADHARBOUR_WHATSAPP_NUMBER` | Fallback company WhatsApp number when none is saved in settings |

### 7.2 Bindings

| Binding | Type | Use |
| --- | --- | --- |
| `DB` | D1 `gradharbour` (migrations in `drizzle/`) | All data |
| `BUCKET` | R2 `gradharbour-uploads` | CV PDFs, proof screenshots |
| `BACKUPS` | R2 `gradharbour-backups` | The daily backup of the database and the uploads, kept 30 days (`server/backup.mjs`) |
| `ASSETS` | Static assets | Large files in the split build |
| `MAIL` | `send_email`, optional | Cloudflare outbound mail |
| `BROWSER` | Browser Run | Cloud apply browser |
| `STUDIO` | Durable Object `ScrapeStudio` (one object, with its own storage) | Reads employers' job lists for Scrape Studio, in steps ([SCRAPE-STUDIO.md](SCRAPE-STUDIO.md)) |
| `LINE` | Durable Object `LiveLine` (one object for each look, without storage) | Passes the live view of a form on where a network lets no direct line in; it cannot read it (`live-line.mjs`) |
| `APPLYDESK_BROWSER` | Provider object, optional | Another cloud apply browser in place of `BROWSER` |
| `RATE_LIMIT_SIGN_IN`, `RATE_LIMIT_FORMS`, `RATE_LIMIT_API` | Rate limit | See 5.4 |

### 7.3 Secrets and other settings

The code reads these names (found by searching `env.<NAME>` in `server/*.mjs`). The repository does not fix whether a name is a secret or a plain variable, except where `docs/HOSTING.md`, `docs/WHATSAPP.md` or `docs/OPERATIONS.md` says "secret". Keys and tokens are secrets. Feature flags are settings; where the type is not documented the table says "setting".

Sign-in and access:

| Name | Type | Meaning |
| --- | --- | --- |
| `GRADHARBOUR_OWNER_EMAIL` | secret | Owner emails, comma separated |
| `HIREBRIDGE_STAFF_EMAILS` | secret | Legacy staff list; gives role `bookings` |
| `GRADHARBOUR_RETIRED_OPERATOR_EMAILS` | setting | Former operators who become read-only |
| `GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_ID`, `GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_SECRET` | secret | Google sign-in client |
| `GRADHARBOUR_GOOGLE_CLIENT_ID`, `GRADHARBOUR_GOOGLE_CLIENT_SECRET` | secret | Google client for the customer job mailbox. Exact split from the sign-in client is unclear. |
| `GRADHARBOUR_PASSWORD_KEY` | secret | Seals stored password hashes. Never change or delete it. |
| `GRADHARBOUR_LOGIN_MAIL_URL`, `GRADHARBOUR_LOGIN_MAIL_KEY` | secret | Login-mail Apps Script address and key |
| `GRADHARBOUR_RESEND_KEY` | secret | Resend API key |
| `GRADHARBOUR_MAIL_FROM` | setting | Sender address for mail. Exact use unclear. |
| `GRADHARBOUR_STAGE_ACCESS_REQUIRED`, `GRADHARBOUR_STAGE_ACCESS_KEY` | setting, secret | Optional pre-launch gate |

Keys for scripts and services:

| Name | Type | Meaning |
| --- | --- | --- |
| `GRADHARBOUR_CONTACT_KEY` | secret | 32 or more characters. Opens the public forms and signs private booking links. |
| `GRADHARBOUR_TURN_KEY_ID`, `GRADHARBOUR_TURN_TOKEN` | setting, secret | Optional. Cloudflare's relay for the live view in networks that block a direct line |
| `GRADHARBOUR_SIGNUP_KEY` | secret | Early-access sign-up key |
| `GRADHARBOUR_BRIDGE_KEY` | secret | Signs calls from `crm-bridge.gs`; equals Script property `BRIDGE_KEY` |
| `GRADHARBOUR_BOOKING_MAIL_KEY` | secret | Key for `booking-mail.gs` |
| `GRADHARBOUR_FEED_KEY` | secret | Lets a scraper feed Contacts (`/api/feed/*`) |
| `GRADHARBOUR_SERVICE_RUN_KEY` | secret | Bearer for `/api/background/application-service` |
| `GRADHARBOUR_HEALTH_KEY` | secret | Bearer for `/api/background/health` |
| `GRADHARBOUR_SERVICE_GATEWAY`, `GRADHARBOUR_SERVICE_GATEWAY_KEY` | secret | Address and key of the outside application gateway (`docs/APPLICATION-SERVICE.md`) |
| `AUTOMATION_SIGNING_SECRET` | secret | Signs webhook automations |
| `GRADHARBOUR_JOB_MAILBOX_KEY` | secret | Optional. Seals the customers' mailbox refresh tokens; without it the key is derived from the vault key (label `job-mailbox`) |
| `GRADHARBOUR_PORTAL_VAULT_KEY`, `GRADHARBOUR_PORTAL_VAULT_KEY_OLD`, `GRADHARBOUR_PORTAL_VAULT_KEY_VERSION` | secret | AES-GCM key for the password vault (the saved log-ins and the password for new accounts), the previous key during a rotation, and the version number ([PASSWORDS.md](PASSWORDS.md)). The HANDOFF lists "set the vault key" as an open step for the founder. |

WhatsApp:

| Name | Type | Meaning |
| --- | --- | --- |
| `WHATSAPP_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` | secret | Meta Cloud API (`docs/WHATSAPP.md`) |
| `ANTHROPIC_API_KEY` | secret | Optional. AI answers for WhatsApp, off until an owner turns them on. |
| `WHATSAPP_AI_MODEL` | setting | Model name for those answers |

Public details and data handling:

| Name | Type | Meaning |
| --- | --- | --- |
| `GRADHARBOUR_PUBLIC_EMAIL` | setting | Public business inbox |
| `GRADHARBOUR_GITHUB_URL` | setting | Public company GitHub address |
| `GRADHARBOUR_DATA_CONTROLLER` | setting | Data controller details for the notices |
| `GRADHARBOUR_GREENHOUSE_BOARDS` | setting | Job boards read by `public-job-sources.mjs`. Exact format unclear. |

Pilot and older engine switches (all default off; production relevance unclear, see `docs/APPLICATION-SERVICE.md`):

`GRADHARBOUR_MODE` (`pilot`), `GRADHARBOUR_CONTROLLED_PILOT`, `GRADHARBOUR_PILOT_EMAILS`, `GRADHARBOUR_PILOT_COMPANY_MAIL`, `GRADHARBOUR_PILOT_DELIVERY_ENABLED`, `GRADHARBOUR_AVAILABILITY_REPLIES_ENABLED`, `GRADHARBOUR_EARLY_ACCESS`, `GRADHARBOUR_INTERVIEW_RECIPIENTS`, `GRADHARBOUR_BOOKING_RECIPIENTS`.

Set outside the Worker:

| Name | Where | Meaning |
| --- | --- | --- |
| `GRADHARBOUR_SITE_ORIGIN` | Build time (`server/build.mjs`) | Same as `--site-origin` |
| `GRADHARBOUR_URL`, `GRADHARBOUR_AGENT_KEY` | Agent computer or cloud routine environment | Site address and the agent's key |
| `GRADHARBOUR_SITE`, `GRADHARBOUR_SITE_ACCESS`, `GRADHARBOUR_ALERT_WEBHOOK`, `GRADHARBOUR_ALERT_SECRET` | `operations/pilot-scheduler.mjs` | Pilot scheduler settings |
| `CRM_DNS` | Tests only | Fake DNS answers |

### 7.4 Feature switches that decide behaviour

| Switch | Where it lives | Default | Effect |
| --- | --- | --- | --- |
| `GRADHARBOUR_SUBMISSIONS_ENABLED` | Worker variable | Off when not set; `false` in `wrangler.jsonc` | Real submissions to employers. Cloud apply "Approve and submit" also needs it (409 otherwise). |
| `accountAccessLive` | same row | `false` | Shows the job-board items on the details checklist. Since 15 Dec 2026 it no longer gates takes, Applied, cloud start or the vault reveal (founder decision: no consent record) |
| `cloudLive` | same row | `false` | Cloud apply sessions |
| `windowFor` | same row | nobody | The customers whose real forms the ApplyJet window on a computer of the team may fill in (`server/window-link.mjs`), switched one by one with `PUT /api/staff/applydesk/window`. For everybody else: made-up customers only |
| `gptFor` | same row | nobody | The customers whose confirmed facts may also go to OpenAI, switched one by one with `PUT /api/staff/applydesk/gpt`; the roster tells the computers (`gpt`). Nobody goes on it before the privacy page names OpenAI and a founder said yes in writing |
| `sendFor` | same row | nobody | The customers for whom the ApplyJet window presses Submit itself, once for a role, switched one by one with `PUT /api/staff/applydesk/send` ([APPLYJET-WINDOW.md](APPLYJET-WINDOW.md#submit-by-itself)) |
| `aiFor` | same row | nobody | The customers whose confirmed facts every AI that is linked to a computer may read (GPT, Grok, Gemini), switched one by one with `PUT /api/staff/applydesk/ai`; the roster tells the computers (`ai`) |
| `parallel` | same row | 4 (range 1 to 8) | Workers at once in the routine |
| `ownerWhatsapp` | same row | none | Number for needs-you alerts |
| `applydesk_autopilot.running` | Per customer | off | Autopilot on or paused for one customer |
| `application_permissions.mode` | Per customer | off | The customer's application service permission |
| `showPrices`, `foundingOffer.show`, `testimonials` | `dist/funnel-config.js` | `false`, `false`, `[]` | Public prices, offer, reviews |
| Company WhatsApp number | WhatsApp settings (owner) | `GRADHARBOUR_WHATSAPP_NUMBER` | The number on the site, in templates and in library answers |
| WhatsApp AI answers | WhatsApp settings (owner) | off | Needs `ANTHROPIC_API_KEY` |

## 8. Release and rules

Rules (full text in `AGENTS.md`, `docs/RELEASE.md`):

| Rule | Detail |
| --- | --- |
| Branches | `main` is live. Personal branches start from the latest `main` and target it in the PR (`docs/RELEASE.md`). |
| Never push to `main` | All changes go by pull request. |
| Founder approval | The founder who asked for a change approves it; the other founder's approval is not needed. Changes to access, owners, deleting, engine switches or real submissions need a founder's written OK in the PR. |
| Migrations | Add-only. Never edit an applied migration. Never run SQL on the live database without a written OK. |
| Submissions | `GRADHARBOUR_SUBMISSIONS_ENABLED` changes only with a founder's written OK. |
| Our tools | Their names and how they work stay in the team: no public page, customer screen, email or answer of the server names them or says that AI applies (`server/check-team-only.mjs`). |
| Public wording | Never says applications are automated. No made-up reviews. For job seekers in every country, not only in Ireland. The team decides the roles; the customer can stop an application. Prices stay off the site. |
| Secrets | Never in the repository, a chat or an issue. |
| Tests | Fictional customers, local D1, mocked providers. |

Release steps (`docs/RELEASE.md`): pull request against `main`, checks pass, the founder approves, squash-merge. If there is a migration, export D1 first (`npx wrangler d1 export gradharbour --remote --output=...`) and then run `npx wrangler d1 migrations apply gradharbour --remote`. Deploy with `npx wrangler deploy` from a clean worktree of `origin/main`. Check `/api/version` shows the new commit. Roll back with `wrangler rollback`. Backups: D1 Time Travel (7 days on the Free plan) and the daily backup of the database and the uploaded files to `BACKUPS`, kept 30 days (`docs/OPERATIONS.md`).

## 9. Outside the Worker

| Piece | Where | Talks to the Worker by |
| --- | --- | --- |
| Company Gmail bridge | `docs/crm-bridge.gs`, runs every 5 minutes in the company Google account | `/api/bridge/*` with `GRADHARBOUR_BRIDGE_KEY`. Sends mail, creates Calendar events with Meet links, reads busy times, writes a Sheet, tracks Gmail replies. |
| Booking mail script | `docs/booking-mail.gs` | `/api/booking-mail/*`. Older path used when the bridge is off. |
| Login mail script | `docs/login-mail.gs` | Worker calls its web app address with `GRADHARBOUR_LOGIN_MAIL_KEY` |
| Resend | Outside | Worker sends mail with `GRADHARBOUR_RESEND_KEY` |
| Google sign-in | Outside | Worker redirects and verifies the ID token |
| Customer job mailbox | Customer's Gmail through Google OAuth | `job-mailbox.mjs` stores a sealed refresh token; the mail tick reads replies and codes |
| Meta WhatsApp Cloud API | Outside | Signed webhook `/api/whatsapp/webhook`; Worker sends replies |
| Telegram | Outside, once an owner gave the token of a bot | Webhook `/api/telegram/webhook`; Worker sends alerts to the team: the employer and fixed words, no customer |
| ApplyJet | Team computer, or a Claude Code cloud routine every hour (`applyjet/gradharbour/rules/RUN.md`) | `/api/agent/*` with a `gha_` key |
| Cloudflare Browser Run | Outside | Through the `BROWSER` binding |
| Employers' public job lists and websites | Outside | `studio-net.mjs`, only from the object behind `STUDIO`, only when the team asked |

## 10. What is live and what is only on the branch

The record of 15 December 2026, from the handoff of 13 December (in the history of the repository) and the branch of that day. The branch has since been merged into `main`:

| Task | Content | Status |
| --- | --- | --- |
| 1 to 6, 17, 13 | Autopilot table and switch, agent link roster, team approval, Apply queue API, notifications, email tracking, eligibility gate, portal vault | Live (PR 46, `add5ba4`, migration `0032` applied) |
| 14 | Log-in codes from the customer's connected job mailbox (the dashboard code box was removed on 23 Dec 2026) | Live |
| 15 | `support@` inbox (migration `0033`, `support-inbox.mjs`) | Built and reviewed on the branch, not released |
| 16 | Application answers and details checklist (`details-checklist.mjs`) | Built and reviewed on the branch, not released |
| 18, 19 | Apply pack, proof, no duplicates; health, digests, honest numbers | Built and reviewed on the branch, not released |
| 20 | Cloud apply with phone approval (migration `0034`, `applydesk-cloud.mjs`) | Built and reviewed on the branch, not released |
| 7 | Customers tab control | Built and reviewed on the branch, not released |
| 8 | Apply queue view in Operations | Built and reviewed on the branch, not released. Issue #63 (the cloud controls in the queue: Start in the cloud, Open live view, Done, continue, Approve and submit, Close) is fixed on the branch |
| 11 | Public wording draft | In Akshay's PR #61, which waits for the founder's written OK. Nothing public changes before then. |
| 12 | Docs and full verification | Done on the branch (docs commit "docs: ApplyJet autopilot operations") |

Migrations `0033` and `0034` are not applied to the live database. Files absent on `main`: `server/applydesk-cloud.mjs`, `server/support-inbox.mjs`, `server/details-checklist.mjs`, `dist/staff-apply-queue.js`.

Open items for the founder, from the HANDOFF: set `GRADHARBOUR_PORTAL_VAULT_KEY`; check MX records before turning on Email Routing; approve the public wording. Open questions listed there: employment agency licence, Google OAuth verification, Workers Paid plan ($5), billing terms, the job Gmail address, salary per role type. The branch waits for the final whole-branch review (it must re-check Tasks 18, 19, 20 and 7) and for the founder's OK to merge and deploy.

Job-board rule (settled 15 December 2026; `applyjet/gradharbour/rules/PLAYBOOK.md` agrees): a team member signs in by hand to the customer's own job accounts with the audited vault reveal and applies by hand. Software never types passwords or codes there, never signs in and never auto-applies. No consent record is checked. The career pages of employers are another matter since 31 December 2026: [PASSWORDS.md](PASSWORDS.md).

## 11. Known gaps in this document

- `docs/CRM.md` after line 189 ("Contacts") was not read in full when this was written. The Contacts tables are described from migration `0029` and the module heads only.
- The `GRADHARBOUR_*` pilot variables are listed from the code. Their production use is unclear.
- Whether the old pilot host and `operations/` scripts are still in use is unclear.
