# Workflow Canvas and Built-in Automations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give Operations > Workflow an n8n-style canvas of the 14 steps, plus automation rules drawn on it (step event → task, team email or webhook). The rules run in our own Worker every 5 minutes at no cost.

**Architecture:**

- **Stage 1 (Tasks 1–3, branch `workflow-canvas`, PR based on `workflow-tab`):**
  - a pure canvas model (`dist/staff-canvas-model.js`, testable in node);
  - a shared-layout route in `server/workflow.mjs`;
  - the SVG canvas screen.
- **Stage 2 (Tasks 4–7, branch `workflow-automations` from `workflow-canvas`, PR based on `workflow-canvas`):**
  - one migration;
  - rules CRUD;
  - a cursor scanner and a leased runner fired by a new `*/5 * * * *` cron;
  - three actions;
  - a hashed-key API;
  - action nodes and rule sheets on the canvas.

**Tech Stack:** Cloudflare Worker (single bundle from `server/build.mjs`), D1, plain ES modules in `dist/`, SVG, node `server/check-*.mjs` checks using the node:sqlite shim.

**Spec:** `docs/superpowers/specs/2026-12-10-workflow-canvas-design.md`

## Global Constraints

- No new dependency; no front-end build; canvas is plain JS + SVG.
- Every coloured state shows a word too: Moving, Slow, Stuck, Not measured; OK, Failed, Never run, Off, Test.
- `prefers-reduced-motion: reduce` stops every animation.
- Canvas default at ≥ 768 px wide, Table default below; both read `GET /api/staff/workflow`.
- Layout is one shared team layout in `crm_settings` key `workflow_canvas`, versioned; stale save → 409.
- Events carry ids and plain categories only — never a name, email, message or CV text.
- No action may email or message a customer. Email recipients must be on the staff list (owner email or an enabled `booking_access` row).
- Test mode is on for every new rule.
  - In test mode: task title starts "[Test] " and is assigned to the owner; email goes to the owner only; webhook body has `"test": true`.
- Actions are retried at most 5 times, with backoff 5 min, 15 min, 1 h, 6 h; then the run is `failed`.
- A run executes at most once per `(rule_id, event_id)`.
- No backfill: an event cursor starts at the time its first rule is turned on.
- At most 25 runs per tick.
- Webhook: https only, no IP-literal host, no `localhost`/`.local`/`.internal`, not our own host. `redirect: 'manual'`, 10 s timeout, 2xx = OK. Signed with HMAC-SHA256 of the raw body using `AUTOMATION_SIGNING_SECRET`. Headers `X-GradHarbour-Signature: sha256=<hex>`, `X-GradHarbour-Event`, `X-GradHarbour-Delivery`.
- Email goes through Resend (`env.GRADHARBOUR_RESEND_KEY`, from `GradHarbour <noreply@<site host>>`). There is no Gmail fallback; without Resend the run fails with "Email needs Resend".
- Roles:
  - owners hold `automations` (create, edit, delete, turn on, keys);
  - admins read rules and runs and may run tests (`workflow`);
  - bookings teammates get 403.
- Runs are kept 90 days; deleting a candidate deletes their runs (FK cascade).
- Migrations only add. Never push to main; no merge or deploy without Deepak's written OK. `GRADHARBOUR_SUBMISSIONS_ENABLED` stays false.
- Commits as Deepak Shebani `shebanideepak@users.noreply.github.com`, ending with the Claude co-author line.

## Review Focus

1. Two cron ticks overlap: one queued run must call its webhook once, not twice (Task 5 test `overlapping ticks`).
2. A rule is edited or deleted while runs are queued: queued runs use the rule as it is now; a deleted rule's queued runs end `failed` with note "Rule deleted"; nothing throws (Task 5 test `rule changed`).
3. A webhook answers 302 to another host: not followed; the run retries then fails (Task 5 test `redirect`).
4. A saved layout holding an unknown id, NaN or 99999: those entries are ignored and the defaults are used (Task 1 test `bad saved layout`).
5. 60 new enquiries arrive at once: tick 1 runs 25, tick 2 runs 25, tick 3 runs 10; none is lost or repeated (Task 5 test `burst`).

---

## Stage 1 — Canvas

### Task 1: Canvas model

**Files:**
- Create: `dist/staff-canvas-model.js` (no imports, no DOM).
- Create: `server/check-canvas.mjs`. Add `node server/check-canvas.mjs` to `.github/workflows/checks.yml` after `check-knowledge`.

**Interfaces:**
- Produces, all exported from `/staff-canvas-model.js`:
  - `CANVAS_NODE = { w: 190, h: 64 }`
  - `CANVAS_LANES`: an array of `[laneId, label, stepIds[]]`:
    - `['leads','Leads',['enquiries','fit-checks','intro-calls']]`
    - `['customers','Customers',['sign-ups','cv-uploads','paid-services']]`
    - `['engine','Job engine',['job-search','matches','applications','replies','interviews']]`
    - `['comms','Support and mail',['support','mail','knowledge']]`
  - `CANVAS_EDGES`: an array of `{ from, to, dashed }`:
    - the 10 solid edges of the chain enquiries → fit-checks → intro-calls → sign-ups → cv-uploads → paid-services → job-search → matches → applications → replies → interviews;
    - the dashed edges `support→sign-ups`, `mail→enquiries`, `knowledge→support`.
  - `canvasDefaults(): Record<id,{x,y}>`, with x = 40 + column × 250 and y = 60 + lane × 150.
  - `canvasMerge(defaults, saved, extraIds = []): Record<id,{x,y}>`
  - `canvasDots(week: number): 0..5`, computed as 0 when week ≤ 0, else `Math.min(5, 1 + Math.floor(Math.log2(week)))`.
  - `canvasPath(a:{x,y}, b:{x,y}): string`
  - `canvasFit(positions, width, height, pad = 24): { scale, tx, ty }`
  - `canvasClamp(scale): number`, clamping to 0.3..2.

- [ ] **Step 1: Write the failing test** in `server/check-canvas.mjs`. It imports `../dist/staff-canvas-model.js` with a file URL.

```js
const d = canvasDefaults();
assert.equal(Object.keys(d).length, 15);
assert.deepEqual(d.enquiries, { x: 40, y: 60 });
assert.deepEqual(d.matches, { x: 290, y: 360 });
assert.equal(CANVAS_EDGES.filter((e) => !e.dashed).length, 10);
// bad saved layout
const merged = canvasMerge(d, { nodes: { enquiries: { x: 500, y: 70 }, nope: { x: 1, y: 1 }, matches: { x: NaN, y: 2 }, mail: { x: 99999, y: 0 } } });
assert.deepEqual(merged.enquiries, { x: 500, y: 70 });
assert.equal('nope' in merged, false);
assert.deepEqual(merged.matches, d.matches);
assert.deepEqual(merged.mail, d.mail);
assert.deepEqual(canvasMerge(d, null), d);
assert.deepEqual(canvasMerge(d, { nodes: { 'rule:r1': { x: 10, y: 20 } } }, ['rule:r1'])['rule:r1'], { x: 10, y: 20 });
assert.deepEqual([0, 1, 3, 8, 500].map(canvasDots), [0, 1, 2, 4, 5]);
assert.equal(canvasPath({ x: 0, y: 0 }, { x: 300, y: 0 }), 'M 190 32 C 245 32, 245 32, 300 32');
const fit = canvasFit({ a: { x: 0, y: 0 }, b: { x: 1000, y: 400 } }, 600, 400);
assert(fit.scale >= 0.3 && fit.scale <= 1);
assert.equal(canvasClamp(9), 2);
assert.equal(canvasClamp(0.01), 0.3);
```

- [ ] **Step 2: Run it.** `node server/check-canvas.mjs`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement the module.**
  - `canvasMerge` accepts only ids in `defaults` or `extraIds`, with finite x and y in −5000..5000.
  - `canvasPath` goes from the right port (`x+w, y+h/2`) to the left port (`x, y+h/2`). The control offset is `max(40, (b.x − (a.x+w)) / 2)`.
  - `canvasFit` is the bounding box of positions plus the node size, scaled into width × height minus pad, clamped, and centred.
- [ ] **Step 4: Run it.** Expected: `Passed: canvas model ...`.
- [ ] **Step 5: Commit.** "Workflow canvas: layout model".

### Task 2: Shared layout route

**Files:**
- Modify: `server/workflow.mjs` (add the route functions).
- Modify: `server/staff.mjs`:
  - `staffNeed`: `/api/staff/workflow/layout` → `'workflow'`;
  - `staffRoute`: mount `GET`/`PUT /api/staff/workflow/layout`.
- Test: `server/check-canvas.mjs`, server part. Copy the Statement/DB shim and `call` helper from `server/check-workflow.mjs`.

**Interfaces:**
- Produces:
  - `GET /api/staff/workflow/layout` → `{ version, nodes, updatedBy, updatedAt }`. Unset gives `{ version: 0, nodes: {} }`.
  - `PUT` with body `{ version, nodes }` → the same shape, with `version + 1`.
  - Errors:
    - 409 `"Someone else saved the layout. Reload to see it."`
    - 422 `"Layout: up to 200 positions, each a known node with x and y between -5000 and 5000."`
  - An id is valid if it matches `/^(?:[a-z][a-z-]{1,19}|rule:[a-z0-9]{1,40})$/`.
  - Storage is `crm_settings` key `workflow_canvas`, value JSON `{version,nodes}`, with `updated_by`/`updated_at` columns.
  - The write is guarded: `INSERT … ON CONFLICT(key) DO UPDATE … WHERE json_extract(crm_settings.value,'$.version') = ?`. Zero rows changed → 409.
  - The audit row is `'Saved workflow layout'`.

- [ ] **Step 1: Write the failing tests:**
  - an empty GET gives version 0;
  - an owner PUT v0 gives v1;
  - an admin PUT v1 gives v2;
  - a second PUT with v1 gives 409, and the GET still shows the admin's nodes;
  - the bookings teammate gets 403 on GET and PUT;
  - `{ x: 'a' }` gives 422;
  - 201 ids give 422;
  - an activity row `'Saved workflow layout'` exists.
- [ ] **Step 2: Run.** Expected: FAIL with 404/405 on the route.
- [ ] **Step 3: Implement** `workflowLayout(env)` and `workflowSaveLayout(request, env, user)` in `server/workflow.mjs`.
- [ ] **Step 4: Run.** `node server/build.mjs && node server/check-canvas.mjs && node server/check-workflow.mjs && node server/check-staff-roles.mjs`. Expected: all pass.
- [ ] **Step 5: Commit.** "Workflow canvas: shared layout".

### Task 3: Canvas screen

**Files:**
- Create: `dist/staff-canvas.js`.
- Modify:
  - `dist/staff.html`: inside `#workflow-steps`:
    - a view switch `#wf-view-canvas` / `#wf-view-table` (`aria-pressed`);
    - `<div id="workflow-canvas">` holding a toolbar with `#wf-zoom-out`, `#wf-zoom-in`, `#wf-fit`, `#wf-arrange` (`aria-pressed`), `#wf-save-layout` and `#wf-reset-layout`;
    - `<svg id="wf-svg" role="group" aria-label="Workflow map">`;
    - `<div id="wf-tip" role="tooltip" hidden>`;
    - the existing table wrapped in `<div id="workflow-table">`.
  - `dist/staff-crm.css`: canvas styles, light colours from existing tones, `@media (prefers-reduced-motion: reduce)` stopping animations.
  - `dist/staff.js`: `import '/staff-canvas.js';`.
  - `dist/staff-workflow.js`: after `paintSteps`, dispatch `document.dispatchEvent(new CustomEvent('gh:workflow-steps', { detail: data }))`.
  - `server/check-crm.mjs`: add `'staff-canvas.js'` to the staff file list.

**Interfaces:**
- Consumes:
  - the Task 1 model exports;
  - Task 2 routes;
  - `gh:workflow-steps` (detail `{ at, steps }`);
  - `api`, `byId` (`/portal-shared.js`);
  - `whenStaffReady`, `el`, `chip`, `say` (`/staff-crm-kit.js`);
  - `openSheet`, `clickable` (`/dash-detail.js`).
- Produces, for Task 7:
  - `export function canvasSetExtras(nodes: {id,label,tone,word,anchor}[], edges: {from,to,dashed,active}[])`, which redraws extra nodes and edges;
  - the event `gh:canvas-port` (detail `{ step }`), sent when a step's right port is clicked or dragged to empty space;
  - the event `gh:canvas-open` (detail `{ id }`), sent when an extra node is clicked;
  - `export function canvasCan()`, which returns `{ save: boolean }`.

- [ ] **Step 1:** Build the screen. Each step node is a `<g>` with `tabindex="0"`, `role="button"` and `aria-label` "<name>: <word>, <waiting> waiting". It holds a rect, a name, a chip-like word and a counts line, and port circles on the left and right.
  - **Lines:** `canvasPath`, dashed where `dashed`. `canvasDots(step.week)` moving circles use `<animateMotion>` along the path, removed under reduced motion. A line into a red step gets class `wf-edge-stuck` (pulse).
  - **Hover and focus** show `#wf-tip` with the lines Last 7 days, Waiting, Oldest wait, Failed in 24 h, Last activity. A line hover gives "<from> → <to>: N in the last 7 days".
  - **Click or Enter** opens `openSheet` with the numbers and an "Open <screen>" link to `step.opens`.
  - **Drag:** dragging a node moves it, dragging the background pans, and the wheel or a pinch zooms (`canvasClamp`).
  - **Arrange mode:** arrow keys move the focused node 16 px.
  - **Save layout** PUTs `{version, nodes}` and shows the 409 text on conflict. It is shown when `canvasCan().save`, which is true for anyone with `workflow`. **Reset layout** restores `canvasDefaults()` (unsaved until Save).
  - **View switch:** the default view is chosen at start from `matchMedia('(min-width: 768px)')`, and the choice is kept in `sessionStorage` key `gh-wf-view`.
- [ ] **Step 2:** `node server/build.mjs`, then `node server/check-static-assets.mjs && node server/check-security.mjs && node server/check-crm.mjs`. Expected: PASS.
- [ ] **Step 3: Browser check, twice**, on the `gh-wf` preview (restart it after the build):
  - the canvas shows 15 nodes and 14 lines;
  - the stuck enquiry fixture is red with the word Stuck, and its line pulses;
  - hover text, sheet and Open link work;
  - drag, zoom, Fit and Arrange with arrow keys work;
  - Save, then a reload keeps the positions;
  - a stale save from a second tab gets 409;
  - Reset works;
  - Table view equals canvas lights;
  - reduced motion (emulated) has no animation;
  - console clean.
  - Repeat as admin, then at 375×812: Table is the default, and the canvas is still reachable and pans.
- [ ] **Step 4:** Commit "Workflow canvas: n8n-style map". Run `sh ../run-checks.sh .` twice, push `workflow-canvas`, and open the PR (base `workflow-tab`). The PR states "Not merged or deployed: needs Deepak's written OK" and ends with the Claude Code line.

## Stage 2 — Automations (branch `workflow-automations` from `workflow-canvas`)

### Task 4: Migration, role and rules API

**Files:**
- Create: `drizzle/0027_automations.sql`.
- Create: `server/automations.mjs`, holding events, rules, runs and the engine (Task 5 adds to it).
- Modify: `server/build.mjs` (add `'automations'` before `'workflow'`).
- Modify: `server/staff.mjs`:
  - `ROLE_CAN.owner` += `'automations'`;
  - `staffNeed`:
    - `/api/staff/automations` GET, `/api/staff/automations/<id>/runs` GET and `/api/staff/automations/<id>/test` POST → `'workflow'`;
    - all other `/api/staff/automations*` and `/api/staff/automation-keys*` → `'automations'`;
  - mount `automationsRoute`.
- Create: `server/check-automations.mjs`, added to `checks.yml`.

**Interfaces:**
- Migration tables:
  - `automation_rules`: `id TEXT PK`, `name` (1–80), `step`, `event`, `filter_field`, `filter_value` (≤ 80), `action` CHECK in (`task`, `email`, `webhook`), `config` (JSON, ≤ 4000), `enabled` 0/1, `test` 0/1 DEFAULT 1, `version` INTEGER, `created_by`, `created_at`, `updated_by`, `updated_at`.
  - `automation_runs`: `id TEXT PK`, `rule_id TEXT NOT NULL`, `event_id` (≤ 200), `event_json` (≤ 2000), `candidate_id TEXT REFERENCES candidates(id) ON DELETE CASCADE`, `status` CHECK in (`queued`, `ok`, `failed`), `attempts`, `next_at`, `lease_until`, `note` (≤ 300), `test` 0/1, `created_at`, `done_at`. It has `UNIQUE(rule_id, event_id)` and an index on `(status, next_at)`.
  - `automation_state`: `key TEXT PK`, `value TEXT`, `updated_at`.
  - `automation_keys`: `id TEXT PK`, `name`, `key_hash` (UNIQUE), `permissions` (JSON), `created_by`, `created_at`, `last_seen_at`, `revoked_at`.
- `AUTOMATION_EVENTS`, keyed by event: `{ step, fields: string[], label }`. The steps and filter fields come from spec 5.3. Filter fields:
  - `enquiry.created`: `source`;
  - `fitcheck.created`: `source`, `recommended_service`;
  - `call.booked`: `kind`;
  - `service.granted`: `service`;
  - `scrape.finished` (step `job-search`, source `service_control` `last_run`, event id `scrape.finished:<at>`): `result` (`ok` or `failed`);
  - `resume.created` (step `cv-tailoring`, source `application_cv_versions.created_at`, has `candidate_id`): none;
  - all other events: none.
  - `step.stuck` is allowed on every step. It matches only events whose `step` equals the rule's step, so it has no filter field.
- Routes:
  - `GET /api/staff/automations` → `{ rules: [rule + lastRun{status,at,note}], events: AUTOMATION_EVENTS, steps: ids }`
  - `POST` → 201 `{ rule }`
  - `PUT /<id>` with `{version, …}` → `{ rule }`, or 409 `"Someone else changed this automation. Reload to see it."`
  - `DELETE /<id>` → `{ ok: true }`, and queued runs → `failed`, "Rule deleted"
  - `GET /<id>/runs` → last 20
  - `POST /<id>/test` (Task 5)
- `automationRuleInput(env, body) → fields`, which answers 422 with:
  - "Name: 1 to 80 characters"
  - "Choose an event."
  - "This event belongs to <step>."
  - "Filter: choose a field this event has."
  - "Choose an action: task, email or webhook."
  - "Task: a title of 1 to 160 characters; only {event}, {step} and {id} may be filled in."
  - "Task: assign it to a team member."
  - "Email: 1 to 5 team members." (any address not on the staff list is refused)
  - "Email: a subject (1 to 120) and text (1 to 1000)."
  - "Webhook: use an https address on a public host."
- Turning a rule on when no other enabled rule has its event sets the `automation_state` key `cursor:<event>` to now, overwriting an older value. Events from while no rule listened are never replayed.
- Routes are mounted as `automationsRoute(request, env, user, url)` in `server/automations.mjs`; Task 6 adds `automationApiRoute(request, env, url)` in `server/automation-api.mjs`.
- Audit rows: "Automation rule created", "Automation rule changed" and "Automation rule deleted", with subject = rule id.

- [ ] **Step 1: Write the failing tests:**
  - an owner creates a task rule, which starts with `test: 1` and version 1;
  - an admin POST gets 403, an admin GET 200, and a bookings GET 403;
  - an email rule to `stranger@example.com` gets 422;
  - webhook rules to `http://x.example`, `https://10.0.0.1/`, `https://localhost/` and `https://gradharbour.example/hook` (our host) each get 422, while `https://hooks.slack.com/services/x` gives 201;
  - a stale PUT gets 409;
  - enabling sets `cursor:enquiry.created`;
  - DELETE turns queued runs failed "Rule deleted";
  - the three audit rows exist.
- [ ] **Step 2: Run.** Expected: FAIL (no route / no table).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `node server/build.mjs && node server/check-automations.mjs && node server/check-staff-roles.mjs`. Expected: PASS.
- [ ] **Step 5: Commit.** "Automations: rules".

### Task 5: Scanner, runner, actions, cron

**Files:**
- Modify: `server/automations.mjs`.
- Modify: `server/workflow.mjs`: extract `async function workflowStepData(env) → { at, steps }`; `workflowSteps` returns `json(await workflowStepData(env))`.
- Modify: `server/worker.mjs` `scheduled`:
  - `controller.cron === '*/5 * * * *'` → `ctx.waitUntil(automationTick(env))`;
  - otherwise → the existing weekly `customerScheduled`.
- Modify: `wrangler.jsonc`: crons `["0 8 * * 1", "*/5 * * * *"]`.
- Test: `server/check-automations.mjs`. Stub `globalThis.fetch` to record calls and answer from a per-URL table.

**Interfaces:**
- `automationScan(env, at) → number`, the number of runs queued. For each event type with an enabled rule:
  - read source rows with `ts >= cursor`, ordered by ts, LIMIT 100;
  - build events `{ id, type, at, test, step, data, link }`, where data holds ids and filter fields only;
  - `INSERT OR IGNORE` one run per matching enabled rule, storing `candidate_id` when the event has one;
  - move the cursor to the largest ts seen.

  `step.stuck` compares each step's light from `workflowStepData` with `automation_state` `light:<step>`. It fires `step.stuck:<step>:<at>` only on a change to red, then stores the light.
- `automationRunDue(env, at) → number`, the number of runs handled:
  - claim up to 25 `queued` runs with `next_at <= at` and an expired lease, each by `UPDATE … SET lease_until = at+120s WHERE id = ? AND (lease_until IS NULL OR lease_until < ?)`;
  - skip any claim with 0 changes;
  - run the action with the rule as it is now (no rule → failed, "Rule deleted").
- `automationTick(env)`: scan, then run due runs. Once a day (`automation_state` key `cleanup_day`) it deletes runs older than 90 days.
- Actions:
  - `automationTask(env, rule, event, at)`: inserts into `staff_tasks` with `created_by 'automation'`, an audit row "Automation: created task" and `...await crmTaskMailJob(env, task, { email: 'automation' }, at)`.
  - `automationEmail(env, rule, event)`: Resend POST, as in `accountEmailSend`.
  - `automationWebhook(env, rule, event, deliveryId)`: signed POST under the constraints above.
  - Each returns `{ ok, note }`. On failure the runner sets `attempts+1`, `next_at` per the backoff list, and `failed` after attempt 5.
- `POST /api/staff/automations/<id>/test` queues and runs at once one made-up event with `test: true`, `id: 'test:<uuid>'`. It returns `{ run }`.

- [ ] **Step 1: Write the failing tests:**
  - **Enquiries:** an enabled test-mode task rule and 1 enquiry give, after a tick, a task "[Test] …" assigned to the owner.
  - **Backfill:** an enquiry older than the cursor gives no run.
  - **Webhook:** a webhook gets the body with no `reply_email`/`message`/`customer_name` strings, the header `x-gradharbour-signature` equal to `sha256=` + HMAC hex of the body, and `"test":true`.
  - **burst:** 60 enquiries give 25, 25, then 10 runs over 3 ticks, and 60 distinct `event_id`s.
  - **overlapping ticks:** two `automationRunDue` calls in parallel with a slow stub give 1 fetch.
  - **redirect:** a 302 answer gives attempt 1 queued with `next_at` +5 min, and after 5 attempts `failed`.
  - **rule changed:** a webhook URL edited before the run is used as edited; a deleted rule gives "Rule deleted".
  - **Email without Resend:** failed, "Email needs Resend". **With Resend:** fetch to `https://api.resend.com/emails` with `to` = the staff list only.
  - **step.stuck:** red on scan 1 fires 1 event; still red on scan 2 fires 0.
  - **mail.failed:** fires only for jobs with `done_at` and `error` set.
  - **Cron split:** `worker.scheduled({ cron: '*/5 * * * *' }, env, ctx)` leaves `service_control` `last_run` unchanged.
  - **Clean-up:** deleting the candidate removes their runs, and runs older than 90 days are cleared.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `node server/build.mjs && node server/check-automations.mjs && node server/check-workflow.mjs`. Expected: PASS.
- [ ] **Step 5: Commit.** "Automations: scanner, runner and actions".

### Task 6: Key API

**Files:**
- Create: `server/automation-api.mjs` (add to `build.mjs`).
- Modify: `server/worker.mjs`: `pathname.startsWith('/api/automation/')` → `automationApiRoute(request, env, url)`.
- Modify: `server/automations.mjs`: key routes.
- Test: `server/check-automations.mjs`.

**Interfaces:**
- Key format `gau_` + 43 base64url characters, stored as `serviceHex(sha256)`. Permissions are a subset of `['steps:read','tasks:write']`.
- Staff routes:
  - `GET /api/staff/automation-keys` → list, without hashes;
  - `POST` with `{name, permissions}` → 201 `{ key, id, name, permissions }` (the key is shown once);
  - `DELETE /<id>` → revoked.
- `GET /api/automation/steps` (steps:read) → `workflowStepData`.
- `POST /api/automation/tasks` (tasks:write) with `{ title, notes?, assignee (staff), dueOn?, recordKey (32 hex) }` → 201 `{ id }`.
  - A repeated `recordKey` → 200 with the same id; its `automation_state` key is `record:<hex>`.
  - The 61st task in an hour for one key → 429 "Too many tasks from this key; try again later."
  - The audit row is "Automation: created task" by `key:<name>`.
- Errors: 401 "Send a valid automation key." and 403 "This key may not do that."

- [ ] **Step 1: Write the failing tests:**
  - no key gives 401, and a revoked key gives 401;
  - a steps-only key gives 403 on tasks;
  - a task to a non-staff assignee gives 422;
  - a repeated recordKey gives one task;
  - the 61st task gives 429;
  - a stored hash ≠ the key, and the list never shows the key.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS, plus `check-security.mjs` PASS.
- [ ] **Step 5: Commit.** "Automations: key API".

### Task 7: Automations on the canvas, settings, docs

**Files:**
- Create: `dist/staff-automations.js`, imported from `dist/staff.js`.
- Modify:
  - `dist/staff.html`: a `#automation-keys` section in the Settings view (`data-need="automations"`) with a name field, permission checkboxes, a create button, a one-time key output and a key list; a "Test mode" badge `#wf-test-badge`.
  - `dist/staff-crm.css`.
  - `docs/OPERATIONS.md`: an "Automations" section covering events, actions, test mode, keys, the webhook signature check example, and the cron note "Deepak confirms the account cron count before deploy".
  - `docs/RELEASE.md`: one line on the cron count.
  - `server/check-crm.mjs`: add the file.

**Interfaces:**
- Consumes `canvasSetExtras`, `canvasCan`, `gh:canvas-port`, `gh:canvas-open` (Task 3) and the Task 4–6 routes.
- **Action nodes** have the id `rule:<id>`, the label "<Action>: <name>" and anchor = the rule step.
  - The word and tone come from `lastRun`: OK/good, Failed/bad, Never run/muted. "Off" is dimmed. "Test" is shown as an extra word when `test`.
  - The edge from step to rule is `active` when the last run is within 7 days.
- **`gh:canvas-port`** (owners only) opens a small menu: Create task, Email the team, Call a webhook. Then a rule sheet: name, event (only this step's events, plus "Step turns Stuck"), optional filter, action fields, Test mode, On. The sheet has Save, Run test, Delete (with confirm), and the last 20 runs.
- **Admins** see the sheet read-only, with Run test.

- [ ] **Step 1:** Build. Then `node server/build.mjs && node server/check-static-assets.mjs && node server/check-security.mjs && node server/check-crm.mjs` → PASS.
- [ ] **Step 2: Browser check, twice:**
  - drag from the Enquiries port and create a test-mode task rule;
  - Run test → a "[Test]" task appears in Tasks, and the node shows OK;
  - add a webhook rule to a local stub URL (`scratchpad` receiver) → Run test, and the stub sees the signature header;
  - a bad URL shows the 422 text inline;
  - create a key, which is shown once, then revoke it;
  - as admin, no create/edit (read-only) but Run test works;
  - at 375×812: no page overflow, the sheet is full width;
  - console clean.
- [ ] **Step 3:** Commit "Automations: canvas nodes, settings and docs". Run `sh ../run-checks.sh .` twice. Push `workflow-automations` and open the PR (base `workflow-canvas`). The PR includes the migration note (0027 after 0026_knowledge; other branches add 0026s), the `AUTOMATION_SIGNING_SECRET` and `GRADHARBOUR_RESEND_KEY` notes (Deepak sets them), the cron-count note, and "Not merged or deployed: needs Deepak's written OK".
