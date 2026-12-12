# Workflow canvas and built-in automations: design

Date: 10 Dec 2026. Builds on the Workflow tab (`docs/superpowers/specs/2026-12-10-workflow-tab-design.md`, PR #33).

## 1. Why

Deepak asked for the Workflow tab to "look like n8n, with animation and hover, everything clickable, connected to anything or any tool, with perfect syncing and data management, and it should work". He then asked for something that "can be installed in the backend and can work in cloud", that is "totally free". Given the choices, he picked automations built into GradHarbour.

Two needs:

0. **Main aim: auto-apply.** The engine lane is the heart of the map and is highlighted: the job scraper finds roles, the resume creator makes a tailored CV for each match, the customer reviews it, we apply, and replies lead to interviews. (Added 10 Dec at Deepak's request.)
1. **See the process as a live map.** The 15 steps become nodes on an n8n-style canvas, joined by animated lines, with the same lights as the table. You hover to read and click to act.
2. **Connect steps to actions.** You drag a line from a step to an action, and the action runs on its own when that step has an event:
   - create a task;
   - email the team;
   - call any tool's webhook (Slack, Telegram, Google Sheets, Make, anything with a URL).

   It runs inside our own Worker for $0.

## 2. Goals, non-goals, anti-goals

Goals:

- An n8n-style canvas:
  - live nodes and animated lines;
  - hover cards, click for details;
  - drag to arrange, with one layout shared by the team;
  - pan and zoom.
- Automation rules drawn on the canvas, each one "when this event happens at this step, do this action". They are stored and versioned, run by a 5-minute cron, and logged with their results.
- A webhook action that reaches any tool with an HTTPS URL, signed so the receiver can trust it.
- A small key-based API, so outside tools can read step counts and create tasks.
- Test mode on by default.

Non-goals:

- A full n8n: no loops, no data mapping between nodes, no code nodes, no 400 ready connectors.
- Messaging customers from an automation (v1 has no customer-facing action).
- Moving existing GradHarbour jobs (mail, calendar, engine) into rules.
- Changing any customer-facing page.

Anti-goals (a failure even if it works):

- An automation that messages a customer.
- Personal data sent to an outside tool.
- A canvas light that disagrees with the table.
- An action that runs twice for one event.
- A monthly bill.

## 3. Constraints

- GradHarbour is one Cloudflare Worker with D1 and static files embedded by `server/build.mjs`. There is no front-end build step, so the canvas is plain JS and SVG.
- The site is on the Workers Free plan:
  - 100,000 requests a day;
  - 10 ms CPU per invocation (time spent waiting on `fetch` does not count);
  - 5 cron triggers per account.

  This Worker has one cron (`0 8 * * 1`). The design adds one (`*/5 * * * *`). The account also runs other Workers with crons (for example `dsm-refresh-cron`), so **Deepak confirms the account's cron count before deploy**: Cloudflare refuses a deploy past the limit.
- Migrations only add. `crm_jobs` has CHECKs on `kind` and `topic`, so automations use their own tables.
- Deepak sets every secret himself (`AUTOMATION_SIGNING_SECRET`), and copies automation keys into outside tools himself.
- Merge, deploy and live SQL each need Deepak's written OK. `GRADHARBOUR_SUBMISSIONS_ENABLED` stays false.

## 4. Approaches

| | Built into GradHarbour (chosen) | Dafthunk on our Cloudflare | Real n8n on a free server |
|---|---|---|---|
| Cost | $0 | About $5/month: Workers Paid, because its Containers and Worker Loaders need it | $0 on Oracle Always Free |
| Where | Our Worker and D1 | Its own Worker plus 8 Durable Objects and a cron every minute | Outside Cloudflare |
| Power | 11 event types, 3 actions, filters | 470+ nodes | 400+ connectors |
| Risk | Smallest; one codebase | A fork to maintain; no staff-only sign-in out of the box | Oracle account and card check; idle servers can be reclaimed |

The builder check found that Dafthunk binds Containers (FFmpeg, DuckDB, a code sandbox), Worker Loaders and an every-minute cron, so it is not free. Deepak chose the built-in path. The webhook action and the key API keep a door open: a real builder can be added later without changing the GradHarbour side.

## 5. Design

### 5.1 The canvas (Operations > Workflow)

The Workflow tab gets a **Canvas | Table** switch. Canvas is the default at 768 px and wider; Table is the default below. Both read `GET /api/staff/workflow`, so their lights cannot differ.

```
 Leads      [Enquiries 3 ●]──▶[Fit checks ●]──▶[Intro calls ●]
                 │ ⚡──▶[Email team]
 Customers  [Sign-ups ●]──▶[CV uploads ●]──▶[Paid services ●]
 Auto-apply [Job scraper ●]──▶[Resume creator ●]──▶[Matches ●]──▶[Applications ●]──▶[Replies ○]──▶[Interviews ●]
 Comms      [Support ●]   [Outgoing mail ●]──⚡──▶[Webhook: Slack]   [Knowledge ●]
```

**Step nodes.** Each is a card about 190 × 64 px with:

- an icon and the name;
- the light chip with its word;
- one line of counts ("3 waiting · 2 days").

Like n8n, each node has port circles on the left and right. Nodes are `<button>`s in reading order.

**Lines.**

- The 11 main steps join in a chain. Support, mail and knowledge join with dashed lines to the steps they serve.
- A line carries moving dots when its source step had items in the last 7 days, from 1 to 5 dots by volume.
- A line into a Stuck step pulses red.
- `prefers-reduced-motion` stops all movement.

**Hover.**

- A node lifts 2 px and shows a card with: Last 7 days, Waiting, Oldest wait, Failed in 24 h, Last activity.
- A line shows "Enquiries → Fit checks: 4 in the last 7 days".

**Click.** A node opens the existing side sheet (`openSheet`) with:

- the numbers;
- "Open <screen>";
- this step's automations;
- "Add automation".

**Arrange.**

- Drag a node to move it. Drag the background to pan. Zoom with the wheel, a pinch, or the + / − / Fit buttons.
- An "Arrange" switch turns on keyboard moves: arrow keys move the focused node 16 px.
- Owners and admins save one shared team layout in `crm_settings` key `workflow_canvas`, with a version: a stale save gets 409, as in the knowledge library. "Reset layout" restores the default lanes.

**Refresh.** On open, and when the tab is shown again after 60 s. Same rules as the table.

### 5.1b One customer's workflow (added 10 Dec on Deepak's ask)

"Each customer who has taken our service has their own workflow; I can switch the customer on top to check their workflow."

- A "Workflow for" switcher above the Canvas/Table switch: Whole team, then each customer with a live paid service (`GET /api/staff/workflow/customers`, newest grant first, label = profile name or email).
- `GET /api/staff/workflow?customer=<id>` answers the same 15 steps for that customer only (404 for an unknown id). Leads and the library are team-wide: `team: true`, grey, shown as "Team-wide" and dimmed on the canvas.
- The customer's Job scraper step counts jobs found for them and waits when ongoing job search or application support has no search settings.
- Same access as the steps (owners and admins). The choice lives in sessionStorage; a customer no longer listed falls back to the whole team. Automations stay team-wide.
- Where the customer is now (Deepak: "make sure everything is clearly visible which step the customer is at now"): the answer has `stage: {now, next, waiting, heldUp}`; `now` is the furthest journey step reached (sign-ups for a new account); each journey step gets `progress` now, waiting, done or not-yet. Shown as a banner (is at / next / also held up with plain reasons), a NOW HERE flag and ticks on the map, and a mark per table row.
- Full screen button on the map (Deepak's ask): the map fills the window; Escape, the button, the table or an Open link leaves it.

### 5.2 Automations on the canvas

- **Make a rule.** Drag from a step's right port to empty space, or use "Add automation" in its sheet. A menu offers:
  - Create task;
  - Email the team;
  - Call a webhook.

  The new action node opens its sheet to set the event, an optional filter and the action's fields.
- **What an action node shows:**
  - its action and name ("Email team: new enquiry");
  - a status dot: last run OK green, failed red, never run grey;
  - when the rule is off, a dimmed node with "Off".
- **The line** from step to action carries dots when the rule ran in the last 7 days.
- **Click an action node** for its sheet:
  - edit, on/off, delete;
  - the last 20 runs;
  - "Run test".
- **Who may change rules.**
  - Owners: create, edit, delete, turn on.
  - Admins: see rules and run tests, nothing else.

  This uses a new `automations` permission in `ROLE_CAN`, for owners only.

### 5.3 Events (what a rule can start from)

A scanner runs every 5 minutes. For each event type it reads rows newer than a timestamp cursor. Event ids are `<type>:<row id>`.

| Event | Step | Source | Counts as one event |
|---|---|---|---|
| `enquiry.created` | Enquiries | `public_enquiries.created_at` | each non-spam enquiry |
| `fitcheck.created` | Fit checks | `funnel_leads.created_at` | each lead |
| `call.booked` | Intro calls | `intro_calls.created_at` | each booking; a moved call is not new |
| `signup.created` | Sign-ups | `candidates.created_at` | each account |
| `service.granted` | Paid services | `customer_services.granted_at` | each grant |
| `scrape.finished` | Job scraper | `service_control` key `last_run` (its `at`) | each job-scraper run; data says whether discovery failed |
| `resume.created` | Resume creator | `application_cv_versions.created_at` | each tailored CV |
| `match.approved` | Matches | `matches.decided_at`, decision `approved` | each approval |
| `application.sent` | Applications | `applications.created_at` | each application |
| `reply.received` | Replies | `job_mail_events.received_at` (not receipts), `application_updates.received_at` | each reply |
| `support.created` | Support | `support_messages.created_at` | each question |
| `mail.failed` | Outgoing mail | `crm_jobs` with `done_at` and `error` set | final failures only, never each retry |
| `knowledge.published` | Knowledge | `kb_versions.at`, action publish or rollback | each publish |
| `step.stuck` | any step | the step's light (`server/workflow.mjs`) | once per red spell: the scanner stores each step's last light and fires when it turns red |

How the scanner behaves:

- **No backfill.** A cursor starts at the time its first rule is turned on, so turning on a rule never replays old enquiries.
- **Ties.** The cursor uses `>=`. A unique `(rule_id, event_id)` index stops repeats, so an action never runs twice for one event.
- **CPU budget.** Each tick handles at most 25 new runs. The rest wait for the next tick, which keeps the 10 ms CPU limit.

**Filters (optional, one per rule).** A filter is one field compared with a value, using fields the event offers. Examples:

- enquiry `topic`;
- fit-check `source`;
- service `service`;
- `step.stuck` `step`.

No free-text conditions.

**Event data (ids and plain categories only):**

```json
{ "id": "enquiry.created:e_123", "type": "enquiry.created", "at": "2026-12-10T19:00:00Z", "test": false,
  "step": "enquiries", "data": { "enquiryId": "e_123", "topic": "services" },
  "link": "https://gradharbour.com/staff#messages" }
```

No names, emails, messages or CV text ever leave GradHarbour in an event.

### 5.4 Actions

| Action | Fields | Does |
|---|---|---|
| Create task | title (may use `{event}`, `{step}`, `{id}`), assignee (staff list), due in N days | inserts a `staff_tasks` row through the existing task code, so the "task assigned" email still applies |
| Email the team | recipients: staff emails only (owner and `booking_access` list), subject, short text (same placeholders) | sends through Resend from noreply@ with the key the log-in codes already use (`server/account-email.mjs`). `crm_jobs` is not used: its topic CHECK cannot take a new topic. If Resend is not set up, the run fails with "Email needs Resend". Never a customer address: the field only accepts addresses on the staff list |
| Call a webhook | HTTPS URL, name | POSTs the event JSON with `X-GradHarbour-Signature: sha256=<HMAC>`, `X-GradHarbour-Event` and `X-GradHarbour-Delivery`. The signing key is `AUTOMATION_SIGNING_SECRET`. Refuses non-HTTPS, IP-address hosts and our own host. 10 s timeout. A 2xx answer is OK |

Every action runs at most 5 times, with backoff of 5 min, 15 min, 1 h and 6 h, then stops as failed. Each attempt is in the run log.

### 5.5 Test mode

- **On by default** for every new rule.
- A rule in test mode:
  - creates its task titled "[Test] …" and assigned to the owner;
  - emails the owner only;
  - sends webhooks with `"test": true`.
- "Run test" sends a made-up event of the rule's type, marked test, at any time.
- An owner turns test mode off rule by rule.

### 5.6 Key API (outside tools → GradHarbour): `/api/automation/*`

**Keys.**

- An owner creates a key in Operations > Settings > Automations. It is shown once (`gau_…`) and stored as SHA-256, like agent keys. Deepak copies it into the outside tool.
- Permissions: `steps:read` and `tasks:write`.

**Routes:**

| Route | Permission | Does |
|---|---|---|
| `GET /api/automation/steps` | steps:read | the 15 step counts and lights |
| `POST /api/automation/tasks` | tasks:write | create a staff task (title, note, due, assignee from the staff list), with a record key so repeats are safe |

**Rules.**

- Each key is rate-limited.
- Every write appears in the Team activity log as "Automation: …".
- There is no delete, no contact lookup and no mail sending.

### 5.7 Data management

New tables (one migration, adds only):

- `automation_rules`:
  - columns: id, name, step, event, filter field and value, action, action JSON, enabled, test, version, created_by, updated_by, updated_at;
  - saves check the version; a stale save gets 409.
- `automation_runs`:
  - columns: id, rule_id, event_id, status (queued, ok, failed), attempts, next_at, note (≤ 300 characters, never personal data), candidate_id when the event has one, created_at, done_at;
  - a unique index on `(rule_id, event_id)`.
- `automation_state`: one row per event cursor and per step's last light.
- `automation_keys`: id, name, SHA-256, permissions, created_by, created_at, revoked_at.

Keeping and deleting:

- Runs keep 90 days. The weekly cron clears older rows.
- Deleting a customer deletes their runs, by `candidate_id`.
- Rule changes go in the Team activity log ("Automation rule changed: <name>").

## 6. Stages

Each stage is one PR, tested twice on desktop and at 375 × 812, and none merged or deployed without Deepak's written OK.

1. **Canvas** (5.1): read-only map, arrange and shared layout.
2. **Automations** (5.2–5.7): migration, scanner and cron, the three actions, test mode, run log, action nodes on the canvas, key API, Settings > Automations.

## 7. Calls I made (Deepak can change any)

- Plain SVG and JS, with no library.
- One shared team layout.
- Events are found by a 5-minute scanner with cursors, so the code paths that create enquiries, bookings and the rest do not change. Cost: up to 5 minutes of delay.
- Only owners change rules.
- Staff-only email: no customer-facing action in v1.
- `mail.failed` counts final failures only. `step.stuck` fires once per red spell. A moved intro call is not a new booking.
- No backfill when a rule is turned on.

From the builder check, now moot or settled:

- Dafthunk's paid features, staff-only sign-in and second API key: moot.
- The contacts route: removed.
- The customer mail route: removed.
- Customer deletion: covered by `candidate_id` on runs.
- Dot status: comes from our own run results.

## 8. Left to the builder of each stage

- Default node positions, icons and dot speed.
- Exact filter fields per event, from the columns listed in 5.3.
- Copy for the sheets.
