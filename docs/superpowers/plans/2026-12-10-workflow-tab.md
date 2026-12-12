# Operations Workflow Tab Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Workflow tab in Operations (`/staff#workflow`) that shows a live light for each of 14 major steps, and a knowledge library that admins edit and owners publish.

**Architecture:** Two new Worker modules: `server/workflow.mjs` (one read-only route, one D1 batch) and `server/knowledge.mjs` (library storage, publish gate, history), plus `server/knowledge-seed.mjs` (starter entries as data). They are added to the module list in `server/build.mjs:63` before `worker`. One add-only migration. One new browser module, `dist/staff-workflow.js`, imported by `dist/staff.js` like `staff-settings.js`. Built with DOM calls only (`el()` from `/staff-crm-kit.js`), no HTML strings.

**Tech Stack:** Cloudflare Worker (plain ES modules concatenated by `server/build.mjs`), D1 (SQLite), checks in `server/check-*.mjs` run with `node:sqlite` against `dist/server/index.js`.

**Spec:** `docs/superpowers/specs/2026-12-10-workflow-tab-design.md`, which uses section 5.2 of `docs/superpowers/specs/2026-12-10-whatsapp-agent-design.md` (on branch `whatsapp-agent`; copy that section's text into the PR description for reviewers).

## Global Constraints

- Migrations only add (no DROP, no RENAME). No SQL by hand on live. Never push to main; merge or deploy only with Deepak's written OK quoted in the PR.
- The library changes no live page, email or bot answer in this build.
- The steps view shows counts and ages only: no names, emails or message text.
- A step with no rows, or whose table is missing, is grey "not measured", never green.
- Only owners publish, archive, roll back or load the starter library; the server enforces it.
- Every publish, archive and rollback writes a `kb_versions` row and an activity row (`auditStaff`) with the entry id, never the answer text.
- Commits as `Deepak Shebani <shebanideepak@users.noreply.github.com>`, each ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Every check runs twice, including failure paths. Browser checks at 1280x800 and 375x812.

## Review Focus

1. Two people edit one entry: the second save or a publish with an old `version` gets 409 and nothing is overwritten (Task 3 test `stale version`).
2. A fresh database (no rows, no `last_run`, no `mail_held_counts` table) loads the steps view without error, every step grey (Task 2 test `empty database`).
3. An admin calling publish, archive, rollback or seed gets 403 "Primary owner access is required."; a `bookings` teammate gets 403 on both workflow routes (Task 1 test).
4. An entry whose answer holds `<script>` or a link to another site: the gate refuses the link, and the browser shows the text as text (Task 3 test `foreign link`; Task 4 browser check).
5. Publishing an entry that still has gate problems is refused with the problem list, and the live snapshot stays the previous one (Task 3 test `publish blocked`).

---

### Task 1: Tables and permissions

**Files:**
- Create: `drizzle/0026_knowledge.sql`; Modify: `drizzle/meta/_journal.json` (append idx 26, tag `0026_knowledge`). Confirm the next free number at PR time; the QA branch and the crm-records PR also add a 0026.
- Modify: `server/staff.mjs:17-21` (`ROLE_CAN`), `server/staff.mjs:27-45` (`staffNeed`)
- Modify: `server/worker.mjs:100` (owner-only message list)
- Modify: `server/check-staff-roles.mjs:61,75,163` (exact role lists)

**Interfaces:**
- Produces: tables `kb_entries`, `kb_versions`, `kb_meta` exactly as the WhatsApp spec section 5.2.1 lists them (columns: `id, kind, topic, service_id, channel, subject, surfaces, bot_mode, title, question, answer, short, legal_anchor, also_on, match, published, state, has_changes, sort, version, updated_by, updated_at, published_by, published_at`; `kb_versions(entry_id, version, action, snapshot, actor, at, note)`, primary key `(entry_id, version, action, at)`; `kb_meta(key, value, updated_by, updated_at)`). CHECKs: `id GLOB` slug shape, `kind IN ('faq','fact','policy','service','template')`, `state IN ('draft','published','archived')`, `has_changes IN (0,1)`, `channel IS NULL OR channel IN ('email','whatsapp')`, `bot_mode IN ('answer','handoff')`.
- Produces permissions: `workflow` and `knowledge` for owner and admin; `knowledge-publish` for owner only. `staffNeed`: `/api/staff/workflow` → `workflow`; `/api/staff/knowledge` and `/api/staff/knowledge/<id>` → `knowledge`; `/api/staff/knowledge/<id>/(publish|archive|rollback)` and `/api/staff/knowledge/seed` → `knowledge-publish`; `/api/staff/knowledge/export` → `knowledge`.

- [ ] **Step 1: Update the role asserts first** in `check-staff-roles.mjs`: owner list gains `knowledge`, `knowledge-publish`, `workflow`; admin list gains `knowledge`, `workflow`. Add: admin `POST /api/staff/knowledge/seed` → 403 with body `Primary owner access is required.`; bookings `GET /api/staff/workflow` → 403.
- [ ] **Step 2:** `node server/build.mjs && node server/check-staff-roles.mjs` → FAIL on the role list.
- [ ] **Step 3:** Write the migration and journal entry; add the permissions, the `staffNeed` branches and `'knowledge-publish'` to the list at `worker.mjs:100`.
- [ ] **Step 4:** Build and run `check-staff-roles.mjs` twice → PASS. (The 403 on `/api/staff/workflow` for bookings passes before Task 2 exists because the permission check runs first.)
- [ ] **Step 5:** Commit "Workflow tab: knowledge tables and permissions".

### Task 2: Steps route

**Files:**
- Create: `server/workflow.mjs`; Modify: `server/build.mjs:63` (add `'workflow'` before `'worker'`), `server/staff.mjs` `staffRoute` (dispatch `GET /api/staff/workflow` to `workflowSteps(env)`)
- Test: create `server/check-workflow.mjs` (harness copied from `server/check-cv-pdf.mjs:1-36`, with owner, admin and bookings headers as in `check-staff-roles.mjs`)

**Interfaces:**
- Produces `async function workflowSteps(env) -> Response` returning JSON `{ at, steps: [{ id, name, week, waiting, oldestAt, lastAt, errors, light, opens }] }` in the order of the spec's table (ids: `enquiries, fit-checks, intro-calls, sign-ups, cv-uploads, paid-services, job-search, matches, applications, replies, interviews, support, mail, knowledge`). `light` is `'green' | 'amber' | 'red' | 'grey'`; `opens` is a staff hash (`#messages`, `#pipeline`, `#customers`, `#engine`, `#today`, `#workflow-library`).
- Produces `function workflowLight({ rows, waiting, oldestAt, errors }, ages, at) -> string`: grey when `rows === 0`; red when `errors > 0` or the oldest waiting item is older than `ages.red`; amber when older than `ages.amber`; else green.
- `WORKFLOW_AGES` constant (hours) per step id, builder's values, listed in the module with one comment line each.
- Waiting definitions (from the spec table, on the real columns): enquiries `workflow_status='new' AND spam_status<>'spam'`; fit checks `status IN ('new','contacted')`; intro calls `status='booked' AND starts_at < now` (held time passed, still booked); sign-ups without a `candidate_cvs` row; `cv_cleanup` rows; paid services `removed_at IS NULL AND expires_on < today` shown as waiting renewal; job search: `service_control` `last_run.at` older than 7 days counts as one waiting item, `last_run.discoveryFailure` truthy counts as an error; matches `decision IS NULL AND withdrawn_at IS NULL AND closed_at IS NULL`; applications: `delegated_work.state IN ('matched','checking')`; replies: `application_updates` count, no waiting; interviews: `application_status_events` with `status IN ('interview','offer')`, no waiting; support `reply IS NULL`; mail: `crm_jobs` with `done_at IS NULL` waiting and `error IS NOT NULL` in the last 24 h as errors, plus `booking_mail.sent_at IS NULL`, plus `mail_held_counts` totals for today only when `sqlite_master` has that table; knowledge: `has_changes=1 OR state='draft'` waiting.

- [ ] **Step 1: Write tests** `empty database` (all 14 steps present, every `light === 'grey'`, status 200), `stuck enquiry` (one `new` enquiry 3 days old → `enquiries.light === 'red'` and `waiting === 1`), `failing mail` (a `crm_jobs` row with `error` set 1 hour ago → `mail.light === 'red'`), `healthy` (an enquiry replied today → `green`), `no personal data` (response text does not contain the test email or message), and `workflowLight` unit cases for each colour.
- [ ] **Step 2:** Run → FAIL (route 404).
- [ ] **Step 3:** Implement `workflowSteps` with one `batch()` of read statements; `workflowLight` as specified.
- [ ] **Step 4:** Add `node server/check-workflow.mjs` to `.github/workflows/checks.yml` after `check-cv-pdf`; build; run twice → PASS.
- [ ] **Step 5:** Commit "Workflow tab: step health route".

### Task 3: Knowledge library server

**Files:**
- Create: `server/knowledge.mjs`, `server/knowledge-seed.mjs`; Modify: `server/build.mjs:63` (add `'knowledge-seed', 'knowledge'` before `'workflow'`), `server/staff.mjs` `staffRoute` (dispatch `/api/staff/knowledge*` to `knowledgeRoute`)
- Test: create `server/check-knowledge.mjs`

**Interfaces:**
- Produces `async function knowledgeRoute(request, env, url, user) -> Response | null`:
  - `GET /api/staff/knowledge` → `{ library, entries: [...] }` (every entry, all states, draft fields plus `published`, `problems`).
  - `PUT /api/staff/knowledge/<id>` body `{ version, kind, topic, title, question, answer, short, legal_anchor, also_on, surfaces, bot_mode, match, service_id, channel, subject, sort }` → saves the draft only `WHERE version = ?` (new id: `version` 0 inserts); answers `{ entry }`; 409 "Someone else changed this entry. Reload to see their version." on a stale version.
  - `POST /api/staff/knowledge/<id>/publish` body `{ version, checkedTerms }` → runs the gate; 422 `{ error, problems }` when it fails; else one `batch()`: update entry (`published` snapshot, `state='published'`, `has_changes=0`, `version+1`) `WHERE id=? AND version=?`, insert `kb_versions`, raise `kb_meta.library`, `auditStaff(..., 'Published knowledge entry', id, ...)`.
  - `POST .../archive` and `POST .../rollback` body `{ version, to }` (rollback copies the snapshot of version `to` into the draft, then publishes through the gate).
  - `GET /api/staff/knowledge/<id>/history` → `{ versions: [{ version, action, actor, at, note }] }`.
  - `POST /api/staff/knowledge/seed` → inserts missing seed ids as drafts (`ON CONFLICT(id) DO NOTHING`), answers `{ added }`.
  - `GET /api/staff/knowledge/export` → JSON file of published snapshots (`Content-Disposition: attachment; filename="gradharbour-knowledge.json"`).
- Produces `function knowledgeProblems(entry, { hosts, checkedTerms = false }) -> string[]` (the gate; `hosts` is the allowed link host list the route builds from the site origin and the `channels` setting), with these pinned rules:
  - lengths: `answer` ≤ 1500 (2000 for `template`), `short` ≤ 200, `title` 1-120.
  - placeholders: library names `whatsapp_number, whatsapp_link, call_minutes, booking_hours, booking_link, fit_check_link, site, linkedin, facebook, instagram, youtube, x, company_email, reply_time, support_hours, retention_days`; `next_open` only with the `bot-system` surface; `first_name, name, email` only for `template`. Any other `{word}` → "Unknown placeholder {word}".
  - money: `/[€£$]\s?\d|\d\s?(?:€|eur|euros?|gbp|usd)\b|\b(?:eur|gbp|usd)\s?\d/i` → "Prices stay off the site".
  - promise words `/\bguarantee|we will refund|we will find you\b/i`: refused for every kind except `policy`.
  - links: every `https?://host` must be the site origin, `irishimmigration.ie`, `wa.me`, or a configured social host (`crmSetting(env.DB,'channels')`); else "Link not allowed: host".
  - `policy`: needs `legal_anchor` starting `/` and `checkedTerms === true` at publish ("Tick: I checked this against the Terms").
  - `topic` in `['services','booking','how-it-works','data','refunds','prices','visa','complaint','account','greeting','other']`; `service` kind needs a `service_id` from `SERVICE_ACCESS` (`server/service-access.mjs:7-14`).
- `KNOWLEDGE_SEED` in `knowledge-seed.mjs`: an array of entries written from today's pages on this branch (`dist/faq.html` questions, `dist/refunds.html` refund wording, `dist/data-privacy.html` data use, `dist/services.html` one `service` entry per `SERVICE_ACCESS` id, `dist/book-call.html` booking facts written with `{call_minutes}` and `{booking_hours}`, the four template ids `reply, book-call, fit-check, whatsapp-hello` from `CRM_DEFAULTS` templates in `server/crm.mjs`, and `visa-questions` as a `policy` with `bot_mode: 'handoff'`). Every seed entry passes `knowledgeProblems` (with `checkedTerms` true for policies).

- [ ] **Step 1: Write tests:** `seed` (owner seeds; every seed entry is a draft; seeding twice adds 0), `admin drafts` (admin saves a draft → 200; admin publish → 403), `stale version` (two saves with the same version: second 409, text unchanged), `publish blocked` (answer with `€49` → 422 listing "Prices stay off the site"; `published` still null), `foreign link` (link to `https://evil.example` → problem "Link not allowed: evil.example"), `policy tick` (policy without `checkedTerms` → 422), `publish` (good entry publishes, `kb_versions` has 1 row, `kb_meta.library` is 1, activity row has the id and not the answer text), `rollback` (publish v1, edit + publish v2, rollback to v1 → published answer equals v1), `export` (only published entries, no drafts), and every `KNOWLEDGE_SEED` entry passes the gate.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement `knowledgeProblems`, `knowledgeRoute`, `KNOWLEDGE_SEED`.
- [ ] **Step 4:** Add `node server/check-knowledge.mjs` to `checks.yml`; build; run twice → PASS. Also run `check-security.mjs` (new routes keep the JSON security headers).
- [ ] **Step 5:** Commit "Workflow tab: knowledge library storage, gate and history".

### Task 4: The Workflow tab in the browser

**Files:**
- Modify: `dist/staff.html` (nav link after Tasks: `<a href="#workflow" data-need="workflow" hidden>` with an inline SVG flow icon and `<span class="s-tab-name">Workflow</span>`; view `<div class="s-view" id="workflow" data-need="workflow" hidden>` holding `<section id="workflow-steps">` and `<section id="workflow-library" data-need="knowledge">`), `dist/staff.js` (add `import '/staff-workflow.js';` next to `staff-settings.js`), `dist/staff-views.js:1` comment (add Workflow).
- Create: `dist/staff-workflow.js`; Modify the Operations stylesheet only where the existing classes do not cover a row light.

**Interfaces:**
- Consumes: Task 2 JSON, Task 3 routes; `api`, `byId` from `/portal-shared.js`; `whenStaffReady`, `el`, `chip`, `say`, `when` from `/staff-crm-kit.js`.
- Steps section: one row per step (name, light as a `chip` with a word, not colour only: "Moving", "Slow", "Stuck", "Not measured"; numbers "7 days", "Waiting", "Oldest"; "Open" link to `opens`). Refresh button; loads on `gh:staff-ready` and when the tab opens.
- Library section: a list grouped by kind with state chips; filter by kind; "Show all N" when more than 8 (house rule: compact, few rows first); an editor (title, kind, topic, question, answer, short, legal page, surfaces) that shows gate problems inline; Save draft; Publish (owners only, with the Terms tick for policies); History with Roll back (owners); Load starter library (owners, shown when the library is empty); Export.

- [ ] **Step 1:** Load the `dashboard-knowledge` skill; keep the existing Operations look (`f-cc` cards, current tokens), no new visual direction.
- [ ] **Step 2:** Build the view; `node server/build.mjs`; run `check-static-assets.mjs` and `check-security.mjs` → PASS.
- [ ] **Step 3: Browser check, twice** on a local preview with `DEV_AS=owner` and fixtures: steps load; a stuck fixture shows "Stuck"; seed; edit an entry with `<script>alert(1)</script>` and a foreign link → saved as text, problem listed, Publish refused; fix, publish, history shows v1; roll back works; Export downloads. Then as admin (Publish, Roll back, Seed hidden; server 403 if forced). Console free of errors. Repeat at 375x812.
- [ ] **Step 4:** Commit "Workflow tab: steps and knowledge library screens".

### Task 5: Docs, full suite, PR

**Files:**
- Modify: `docs/OPERATIONS.md` (a "Workflow tab" section: what each light means, who can publish, that the library does not change live pages yet), `docs/RELEASE.md` (one line: when a release changes what customers are told, list the library entries to update).

- [ ] **Step 1:** Write the docs.
- [ ] **Step 2:** `sh ../run-checks.sh .` → every check PASS (twice).
- [ ] **Step 3:** Push `workflow-tab` (never main), open a PR with the spec link, the copied section 5.2 text, screenshots (desktop and mobile), the migration-number note, and "Not merged or deployed: needs Deepak's written OK". Bind it with the ccd_pr tools.
- [ ] **Step 4:** Commit any review fixes as new commits.
