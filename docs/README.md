# The guides: what to read, and where everything stands

For people and for any AI: ChatGPT and Codex, Grok, Claude, Gemini, Copilot. All of them follow one set of rules, [AGENTS.md](../AGENTS.md). An AI that does not open it by itself gets this one line from you: "Read AGENTS.md and docs/README.md first, and follow them."

| File at the top | Who opens it |
| --- | --- |
| [AGENTS.md](../AGENTS.md) | Everybody. The only place where rules are written |
| [CLAUDE.md](../CLAUDE.md), [GEMINI.md](../GEMINI.md), [.github/copilot-instructions.md](../.github/copilot-instructions.md) | Claude, Gemini and Copilot. They only point to AGENTS.md, so write no rules there |
| [PROGRESS.md](../PROGRESS.md) | What was done, when, and what is left |

## I want to run the business

[STEPS.md](STEPS.md): what to do each day, week and month, a new customer from A to Z, a new teammate, and what to do when something fails.

## I want to change something

| What | Where it stands | Guide |
| --- | --- | --- |
| **A service**: its name, on sale or not, what it covers | `server/services.mjs`, the one list | [AGENTS.md](../AGENTS.md), Services |
| A colour, a card, an icon, a graph, the menu | `dist/dash-colours.css`, `dist/staff-look.css`, `dist/staff-icons.js` | [LOOK.md](LOOK.md) |
| A page of the website | `dist/<page>.html` | [ARCHITECTURE.md](ARCHITECTURE.md) |
| The customer's dashboard | `dist/dashboard.html`, `dist/customer-*.js` | [WORKFLOWS.md](WORKFLOWS.md) |
| A page of Operations | `dist/staff.html`, `dist/staff-*.js` | [CRM.md](CRM.md), [OPERATIONS.md](OPERATIONS.md) |
| A list on the Database page of Operations | `server/data-kinds.mjs` | [DATABASE-PAGE.md](DATABASE-PAGE.md) |
| The text behind a small "?" | `dist/staff-help.js` | |
| What the server does | `server/<name>.mjs`; a new file also goes in the list in `server/build.mjs` | [ARCHITECTURE.md](ARCHITECTURE.md), 3.1 |
| A table or column of the database | a new file in `drizzle/` that only adds, and its lines in `docs/data-map.json` | [DATA-MODEL.md](DATA-MODEL.md), section 2 |
| What customers are told, such as reply times | Operations > Workflow > knowledge library | [KNOWLEDGE-CHANGES.md](KNOWLEDGE-CHANGES.md) |
| How jobs are searched and applied for | `applyjet/gradharbour/rules/` | [APPLYJET.md](APPLYJET.md) |
| What can be said to the ApplyJet app, and what wants a yes | `dist/staff-app-words.js`, `dist/staff-app-text.js` | [VOICE.md](VOICE.md) |
| The log-ins of a customer, and what a computer gets of them | `server/applydesk-vault.mjs`, `server/window-login.mjs` | [PASSWORDS.md](PASSWORDS.md) |

## How the data is connected

One fact stands in one place. Everything else asks for it, so a change is made once.

**What is stored, and what it means:** [DATA-MAP.md](DATA-MAP.md) says it for every table, column, stored file and setting. Open it before you look into the code.

```
server/services.mjs ──► Operations: Services of a customer, "Give a service", automations, leads, exports
                    ──► the customer's dashboard and every email about a service
                    ──► the contact form, the fit check, and the software that does the work
                    ──► server/check-facts.mjs: fails when the website says something else

the database (D1)   ──► one row for each customer, role and service. The customer's dashboard and Operations read the same rows,
                        so a change on one side is there on the other
the files (R2)      ──► CVs, letters and proof
the settings        ──► Operations > Settings and Control. Keys only in the secret settings of Cloudflare
```

### What to change next

After a change, run the check of that line. It names every place that still says something else, so nobody has to remember them.

| I changed | It reaches by itself | Still by hand | The check that tells |
| --- | --- | --- | --- |
| A service | Operations, the customer's dashboard, emails, forms, automations | The website texts, the knowledge library | `node server/check-services-connected.mjs --list` |
| A fact, such as how long we keep messages | Pages and answers that read it | The line in KNOWLEDGE-CHANGES.md | `node server/check-knowledge-drift.mjs --list` |
| Who decides, what we promise | | Every page that says it | `check-customer-wording.mjs`, `check-team-decides-wording.mjs`, `check-no-customer-approval.mjs` |
| The name of a tool | | It may never reach a customer | `check-team-only.mjs` |
| A colour or a card | Both dashboards | | `check-staff-look.mjs`, `check-dashboard-look.mjs`, `check-customer-look.mjs` |
| What a role may do (`ROLE_CAN`, `staffNeed` in `server/staff.mjs`) | "What each access opens" in Team | | `check-staff-roles.mjs`, `check-staff-pages.mjs` |
| What stands in the activity log | The activity log and Live | The words in `server/live.mjs` | `check-live.mjs` |
| A page or a button of Operations | | The help text, the tour of the page | `check-help.mjs`, `check-staff-menu.mjs` |
| A table or column of the database, a setting, or a kind of stored file | | Its line in `docs/data-map.json`, then `node scripts/data-map.mjs` | `check-data-map.mjs` |
| A table with something about a customer | | What deleting removes: `server/forget.mjs`, `application-admin.mjs` | `check-application-service.mjs`, `check-funnel-growth.mjs` |
| A table people should find on the Database page | Its number, its list, the search, archive and delete | Its entry in `server/data-kinds.mjs`, and `shelf` in every reader of the table | `check-data-page.mjs`, `check-data-shelf.mjs` |

## The folders

| Folder | What is in it |
| --- | --- |
| `dist/` | What a browser gets: pages, styles, scripts, pictures. `staff-*` goes to the team only. `dist/server/` is made by the build: never edit it |
| `server/` | The server, one file for each subject, and its tests (`check-*.mjs`) |
| `drizzle/` | The database, step by step. Files are only added |
| `applyjet/` | The tool of the team that does the job work |
| `operations/`, `scripts/` | Small tools: the old Ireland pilot, running all checks, the test browser |
| `docs/` | These guides. `docs/superpowers/` holds old designs: history, not rules |
| `_pc/` | Only on Akshay's computer, never on GitHub: backups, downloads, pictures. Its own `README.md` says what is where |

## Every guide

- **The system:** [ARCHITECTURE](ARCHITECTURE.md), [DATA-MAP](DATA-MAP.md) (what every table, column, stored file and setting holds), [DATA-MODEL](DATA-MODEL.md) (how the data hangs together, and how the database is changed), [DATA-STORAGE](DATA-STORAGE.md) (where data may live), [WORKFLOWS](WORKFLOWS.md), [SECURITY](SECURITY.md)
- **Operations:** [OPERATIONS](OPERATIONS.md), [CRM](CRM.md), [LOOK](LOOK.md), [BOOKINGS](BOOKINGS.md), [FUNNEL](FUNNEL.md), [EMAIL-MARKETING](EMAIL-MARKETING.md), [WHATSAPP](WHATSAPP.md), [JOB-MAILBOX](JOB-MAILBOX.md), [CV-CHECKER](CV-CHECKER.md), [LINKEDIN](LINKEDIN.md)
- **The job work:** [AUTO-APPLY](AUTO-APPLY.md) (the plan and where it stands), [APPLYJET](APPLYJET.md), [AGENT-LINK](AGENT-LINK.md), [COMPUTERS](COMPUTERS.md), [APPLYJET-APP](APPLYJET-APP.md) (the app of the team: rooms, customers, your turn), [VOICE](VOICE.md) (what can be said to that app), [APPLYJET-WINDOW](APPLYJET-WINDOW.md) (a signed-in browser for each customer), [PASSWORDS](PASSWORDS.md) (their log-ins, and accounts on career pages), [SCRAPE-STUDIO](SCRAPE-STUDIO.md), [APPLICATION-SERVICE](APPLICATION-SERVICE.md), [APPLYDESK-CLOUD](APPLYDESK-CLOUD.md), [NEW-VERSIONS](NEW-VERSIONS.md)
- **Going live:** [RELEASE](RELEASE.md), [HOSTING](HOSTING.md), [STAGING-RUN](STAGING-RUN.md), [KNOWLEDGE-CHANGES](KNOWLEDGE-CHANGES.md)
