# Operations > Workflow tab: design

Date: 10 Dec 2026. Asked by Deepak: "Add a workflow tab in the backend to check our workflow process of every major step, also including our knowledge library." Library scope, his answer: "read and edit both".

## Why

The team needs one screen that shows whether every major step of the GradHarbour process is moving, and where it is stuck. The same tab holds the knowledge library: the one place for what we tell customers (services, guarantee, policies, FAQ answers, reply templates).

## Goals

- One tab, **Workflow** (`#workflow`), in Operations, for owners and admins.
- **Steps view:** every major step in order, with live numbers, a light (green, amber, red) and a link to the tab that fixes it.
- **Knowledge library view:** read every entry; admins and owners edit drafts; only owners publish, archive and roll back. Every change is kept in history.

## Non-goals (this build)

- The library does not yet change any live page, email or bot answer. Rendering into pages is stage 1b of the WhatsApp design (section 5.2.7); the bot is stage 2.
- No drift check, no template merge, no `GET /api/agent/knowledge` (that route needs Deepak's written OK).
- No new automation: the steps view only reads.

## Anti-goals

- A green light that hides a real problem. A step with no data source yet shows grey "not measured", never green.
- Customer data on the steps view. It shows counts and ages only, no names or emails.
- A library edit that reaches customers without an owner publishing it.

## Approaches

1. **Chosen: one Workflow tab with two views (Steps, Knowledge library).** Matches Deepak's words ("a workflow tab ... including our knowledge library").
2. Two tabs (Workflow and Knowledge), as the WhatsApp design has it. More tabs in an already long nav; rejected.
3. Steps only, library later. Rejected by Deepak ("read and edit both").

## Steps view

One read-only route, `GET /api/staff/workflow`, one D1 batch. For each step: count in the last 7 days, waiting now, age of the oldest waiting item, last activity, errors in the last 24 hours, the light, and the tab to open.

| # | Step | Source | Waiting means | Opens |
|---|---|---|---|---|
| 1 | Website enquiries | `public_enquiries` | not answered | Messages |
| 2 | Fit checks | `funnel_leads` | not followed up | Pipeline |
| 3 | Intro calls | `intro_calls` | booked, not yet held | Pipeline |
| 4 | Sign-ups | `candidates` | no CV yet | Customers |
| 5 | CV uploads | `candidate_cvs`, `cv_cleanup` | old files not yet removed | Customers |
| 6 | Paid services | `customer_services` | started, not delivered | Customers |
| 7 | Job search runs | `service_control`, `delegated_work` | run overdue | Engine |
| 8 | Matches to review | `matches` | customer has not decided | Today |
| 9 | Applications sent | `applications` | approved, not sent | Engine |
| 10 | Employer replies | `job_mail_events`, `application_updates` | reply not yet shown to customer | Customers |
| 11 | Interviews and offers | `application_status_events` | - | Customers |
| 12 | Support questions | `support_messages` | not answered | Messages |
| 13 | Outgoing mail | `crm_jobs`, `booking_mail`, `mail_held_counts` when present | queued, failed or held | Messages |
| 14 | Knowledge library | `kb_entries`, `kb_meta` | drafts with changes not published | Workflow > Library |

Light rules: red when a step has errors in the last 24 hours or its oldest waiting item is past its red age; amber past its amber age; green otherwise; grey when the source table is missing or empty. Ages are code constants per step (builder's call, listed in the code).

## Knowledge library view

The library parts of `docs/superpowers/specs/2026-12-10-whatsapp-agent-design.md` section 5.2 that make it readable and editable:

- **Storage** (5.2.1): one migration with `kb_entries`, `kb_versions`, `kb_meta`, exactly as specified. Next free migration number is confirmed at PR time (other open PRs add 0026).
- **Permissions** (5.2.4): `knowledge` for owner and admin (read, create and save drafts); `knowledge-publish` for owner only (publish, archive, roll back, load starter library). Every publish, archive and rollback writes a `kb_versions` row and an activity row (entry id only, no answer text). Publish is one batch that checks the expected version.
- **Publish gate** (5.2.5), this subset: length caps (1,500 answer, 2,000 template, 200 short), unknown placeholders for the kind (5.2.2), money patterns, promise words ("guarantee", "we will refund"), links outside the allowlist, and policy entries need a legal page link plus the owner's "I checked this against the Terms" tick. A draft that fails is saved with its problems listed; it cannot be published.
- **Starter library** (5.2.9): owner-only "Load starter library" inserts missing ids as drafts from `server/knowledge-seed.mjs`, written from what the site says today. Nothing is published by loading.
- **Screens:** a list grouped by kind (FAQ, fact, policy, service, template) with state (draft, published, changes waiting, archived); an editor; a history list per entry with roll back; Export (JSON of published entries).

## Constraints

- Migrations only add. No live SQL by hand. Never push to main; merge and deploy only with Deepak's written OK in the PR.
- Every check runs twice, including failure paths; desktop and mobile checked in the browser.

## Left to the builder

Exact SQL per step, the amber and red ages, the starter entries' wording (taken from the live pages, with the refund wording from `/refunds`), and the layout within the Operations look.
