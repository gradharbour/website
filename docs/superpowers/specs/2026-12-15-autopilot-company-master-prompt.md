# GradHarbour autopilot company: master build prompt (A to Z)

Written 15 December 2026 from Deepak's brief. Audited against `main` at b8c4dc7 (live).

This document is the single prompt for every Claude session that builds GradHarbour from here to launch and beyond. Paste the
"Session prompt" (section 9) into a new session together with the phase number. Each phase ends in its own pull request.

---

## 0. Deepak's brief, in his own words (summarised faithfully)

- Everything the company does should run automatically. This covers applying for jobs, tailoring CVs, keeping the customer
  updated, and drafting emails.
- The website must not look AI-generated. Remove the green (teal) theme and use blue.
- Emails sent to customers must read like a person wrote them, not like AI.
- The customer journey works like this:
  1. The customer comes to the website, logs in and uploads their CV.
  2. We confirm payment. Payment is taken outside the website: the customer contacts us on WhatsApp and we tell them how to
     pay. Leave payments out of the build.
  3. We press "Start applications".
  4. From then on, GradHarbour applies to 10 to 15 jobs every day and tailors the CV for each job.
- At the start, optimise the customer's LinkedIn profile once they give access.
- Ask every customer to create a separate email address used only for job applications. GradHarbour gets access to it.
  When companies reply, GradHarbour tells the customer by email and shows the reply in their dashboard.
- Customers are told "we have a team". The back end knows the work is done by AI workers.
- Build the company like a real company:
  - separate AI workers for QA, development, design, applying for jobs and customer care;
  - a CEO who assigns the work;
  - an HR worker who manages the workers;
  - everything else a proper company needs.
- The prompt should cover UI, back end, front end and design, phase by phase, however long it is. We release soon.

---

## 1. Non-negotiables (every phase, every worker)

These win over anything else in this document. A worker that cannot do something without breaking one stops and reports.

### 1.1 Repository and release rules (from `AGENTS.md`, unchanged)

- Never push to `main`. Work on a branch and open a pull request.
- The founder who asked for the change (Akshay or Deepak), or their AI on their instruction, merges it and publishes that
  `main` commit. Write the commit and the site version in the pull request.
- Changes to access, owners, deleting, engine switches or real employer submissions need a founder's written OK in the PR.
- Never delete, overwrite, reset or bulk-edit live records. Never run SQL by hand on the live database. Migrations only add.
  Export the live database before a release that adds a migration.
- Never put keys, passwords, tokens or customer files in the repository. Secrets go in with `wrangler secret put`.
- Tests use fictional people on `@example.com` or `.invalid` only. No real CVs.
- `server/*.mjs` share one scope with no imports; `node server/build.mjs` bundles them. No npm in the Worker.
- Form boxes carry a label only, never example text.
- Test every change twice, including the failure path. `sh scripts/run-checks.sh .` and
  `python -m pytest -q apply-desk/tests` must pass before a PR.

### 1.2 Honesty and the law (Ireland and the EU)

The positioning is "a team that runs your job search". That is true: real people (the founders and staff) own every
customer, review the work and approve every final submission. The AI workers are how the team works. Keep it true:

- Never invent people. No fake staff names, photos, titles or "Sarah from our team" signatures. Emails are signed by a real
  team member who approved them, or by "The GradHarbour team".
- Never invent reviews, numbers, success rates, partner logos or press.
- Never deny using software or AI if a customer asks. Answer plainly; the reply template exists in the support library.
- The privacy policy states that we use automated tools, including AI, to find roles, tailor CVs, draft messages and read
  the job mailbox. It must also say that a person reviews and approves before anything is sent to an employer
  (GDPR Articles 13 and 22).
- Any AI that chats with a person in real time (the WhatsApp reply agent, a website chat) must say it is an automated
  assistant and offer a person (EU AI Act Article 50, in force from August 2026).
- No promise of a job, an interview, a visa or sponsorship. The "guarantee an interview / 100% refund" claim must be reviewed
  by the solicitor before it stays anywhere. It currently appears in two places: the homepage JSON-LD FAQ and the
  `fit-nurture-2-week` email. No personal visa advice.
- Ireland only. Prices stay off the site.
- An employment agency licence may be needed (Employment Agency Act 1971). This is a founder decision before charging.

### 1.3 Platform rules (job sites and Google)

- Software never types a password into a job site or a sign-in page, never solves a CAPTCHA and never enters a one-time
  code. Those pause the run for a person.
- Software never applies through LinkedIn Easy Apply, Indeed Apply or any job-board "quick apply", and never automates
  LinkedIn. Their terms forbid it, and accounts get banned. A team member may do these by hand with the customer's consent.
- A named person approves every final Submit (cloud apply, `cloudLive`). `GRADHARBOUR_SUBMISSIONS_ENABLED` stays false until
  a founder's written OK.
- Gmail access uses Google OAuth with the customer's consent. `gmail.readonly` and `gmail.send` are restricted scopes:
  publishing the app for real customers needs Google verification and a yearly security assessment (CASA). Until then,
  use the forwarding route in Phase 5.

---

## 2. What exists today (audit, 15 Dec 2026)

Legend: **Done** = live and tested. **Built** = merged but switched off or never run for real. **Partly** = some of it.
**Missing** = not started.

| Area | State | Where / what is missing |
| --- | --- | --- |
| Public site (home, services, about, FAQ, fit check, booking, legal pages) | Done | `dist/*.html`, `site-v3.css`. Teal brand colour throughout; reads templated in places. |
| Fit check, nurture emails, intro call booking, reminders | Done | `funnel*.mjs`, `crm-booking.mjs`. Emails formal and list-heavy. |
| Sign-in (Google, email code), accounts, password | Done | `account-*.mjs`. Google OAuth app not yet verified. |
| Customer dashboard (CV upload, details checklist, applications, matches, support, sessions) | Done | `dashboard.html`, `portal*.js`. |
| Services given by staff (paid-service gate, "service is on" email) | Done | `customer-services.mjs`. This is the manual "payment confirmed" switch. |
| Operations (staff) workspace: Today, customers, CRM, tasks, calendar, reporting, knowledge, WhatsApp inbox, automations, launch checklist | Done | `staff.html` and modules. |
| Apply Desk autopilot: roster, daily cap, scout, screen, tailor, apply queue, health, digests | Built | `applydesk-autopilot.mjs`, `apply-desk/autopilot.py`. Default cap is 8 a day (range 1 to 20). Never run for a real customer. |
| CV tailoring with ATS floor 85 and fact guard | Partly | `apply-desk/tailor.py`; Akshay's PRs #68, #69 and #64 are open. |
| Cloud apply with human approval, live view, phone controls | Built | `applydesk-cloud.mjs`, #63 closed. No browser provider adapter, so it cannot run. `cloudLive` is off. |
| Job mailbox (Gmail OAuth read and send), employer replies into the dashboard | Built | `job-mailbox.mjs`, `job-updates.mjs`. Restricted Gmail scopes need verification. |
| Portal accounts vault, one-time codes | Done | `applydesk-vault.mjs`, KV `APPLYDESK_CODES`, vault key set. |
| Connections panel (team-run job accounts per customer, collect-login link) | Built, not merged | PR #77. Aimed at the old branch; needs retargeting to `main` and the founder's OK (it removes a consent gate). |
| LinkedIn optimisation | Partly | Sold as a service ("LinkedIn copy"); no audit, scoring or delivery flow in the product. |
| WhatsApp reply agent with human handoff | Partly | Design `2026-12-10-whatsapp-agent-design.md`, inbox built; 4 WhatsApp secrets not set. |
| AI company layer (CEO, HR, departments, task board between workers) | Missing | Only the 10 Apply Desk agents exist (`apply-desk/.claude/agents`). |
| Weekly customer update | Done, needs voice | A count list ("Confirmed applications: 4"), not a letter. |
| Email voice rules and lint | Missing | No shared voice guide; no test that blocks AI tells. |
| Automations (rules, webhooks, tasks, daily email cap) | Done | `automations.mjs`; 10 small fixes deferred. |
| Payments | Out of scope | Taken on WhatsApp; staff turn the service on in the customer file. |

Live secrets set: Google sign-in, Resend, vault key, contact key, automation signing key, password key, owner email.
Missing: `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`,
`GRADHARBOUR_BRIDGE_KEY`, `GRADHARBOUR_BOOKING_MAIL_KEY`, `GRADHARBOUR_FEED_KEY`, optional `ANTHROPIC_API_KEY`.

---

## 3. The customer journey we are building (target)

Every step lists what the customer sees, what runs behind it, and who (worker or person) owns it.

1. **Visit.** The customer finds the site and reads what we do. The site is blue and calm, with real photographs. Owner:
   Design and Growth.
2. **Fit check or WhatsApp.** The customer answers 6 questions or messages us. They get the fit result email at once. The
   WhatsApp assistant says it is automated and hands over to a person for price and payment. Owner: Customer care.
3. **Intro call (optional).** The customer books a slot and gets a confirmation and reminders. Owner: Customer care.
4. **Account.** The customer signs in with Google or an email code. Owner: the system.
5. **Set-up.** The customer works through the details checklist: CV, target roles, locations, salary floor, permission
   dates (as they state them), languages, application answers and consent. Owner: Onboarding worker.
6. **Payment confirmed (manual).** A staff member turns the service on in the customer file, and the "service is on" email
   goes out. Owner: a person (Finance desk logs it).
7. **Job mailbox.**
   - The customer gets a step-by-step guide to create a new Gmail used only for applications.
   - They connect it, by Google consent or by forwarding (Phase 5).
   - Its status shows on the dashboard.
   - Owner: Onboarding worker.
8. **LinkedIn kick-off.**
   - The customer chooses one of two routes:
     - a) we send them rewritten sections to paste in;
     - b) they grant a team member access and that person edits by hand.
   - The dashboard shows a before-and-after score.
   - Owner: LinkedIn desk.
9. **Start applications.** A staff member presses Start (the autopilot switch), and the first batch runs that day. Owner:
   CEO worker, approved by a person.
10. **Every working day:**
    - Scout finds roles and Screen keeps the fits.
    - Tailor writes a CV, and a cover letter where needed, for each role. Each must pass the fact guard and an ATS score of
      85 or more.
    - The application goes out by the right route. A person approves each final submit.
    - Target 12 a day per customer (range 10 to 15, hard cap 20).
    - Owner: Apply desk.
11. **Replies.** The job inbox is read every 15 minutes. Each reply is sorted into one of: interview, assessment, recruiter
    question, rejection, offer, or other. For each reply:
    - the dashboard updates;
    - the customer gets a short, human email (and WhatsApp if they opted in);
    - for an interview, a calendar slot is proposed and reply drafts wait for the customer's OK.
    - Owner: Inbox desk.
12. **Weekly letter.**
    - Every Friday the customer gets a short personal note. It says what we sent, what came back, one thing we learned,
      and what we will do next week.
    - Owner: Customer care.
13. **End of period.** The customer gets a renewal or wrap-up email and an export of everything sent. Owner: Customer care,
    with a person approving.

---

## 4. The AI company (workers, roles, reporting lines)

Build this as a real organisation inside Operations. Each worker is a Claude agent (or routine) with a written charter in
`company/workers/<id>.md`. Each worker has one job, inputs, outputs, tools, limits, KPIs and an escalation path. Workers
never talk to customers or employers on their own except through approved templates and the human-approval gates.

### 4.1 The org chart

```
Founders (Deepak, Akshay): set goals, approve gates, own money and law
└── CEO worker: plans the day, assigns tasks, chases blockers, reports
    ├── HR worker: roster of workers, capacity, onboarding new workers, reviews, retiring a worker
    ├── Operations desk
    │   ├── Onboarding worker: set-up checklist, job mailbox guide, LinkedIn kick-off
    │   ├── Apply desk lead (the existing coordinator)
    │   │   ├── Scout, Screener, Resume writer, Cover letter writer, ATS hound, Resume QA, Apply assistant, Tracker
    │   ├── Inbox desk (the existing inbox monitor): employer replies, interview scheduling, drafts
    │   └── LinkedIn desk: profile audit, rewrite, before/after score
    ├── Customer care desk: support inbox, WhatsApp first replies (disclosed), weekly letters, renewals
    ├── Quality desk (QA): checks every outgoing CV, letter and email; nightly end-to-end test with a fictional customer
    ├── Engineering desk: developer worker (fixes, features, PRs), release worker (checks, deploy after founder OK)
    ├── Design desk: UI, brand, screenshots review, accessibility
    ├── Growth desk: content, SEO pages, LinkedIn posts for the company, referral asks (drafts only)
    ├── Finance desk: payment log from WhatsApp, service periods, renewals due (no payment handling)
    └── Compliance desk: privacy requests, data retention, licence and policy checks, AI disclosure audit
```

### 4.2 What every charter contains

1. **Purpose:** one sentence.
2. **Triggers:** schedule (for example, every weekday at 07:00 Dublin) or event (for example, `reply.received`).
3. **Inputs:** the exact API routes or tables it reads.
4. **Outputs:** the exact rows, drafts or PRs it writes.
5. **Limits:** what it may never do (from section 1), daily volume caps and its cost budget.
6. **Hand-offs:** which worker or person gets its output.
7. **KPIs:** two to four numbers, measured in Reporting.
8. **Escalation:** when to stop and raise a task for a person.

### 4.3 How work moves

- The **Company board** in Operations has one task list with columns: Inbox, Assigned, Doing, Waiting for a person, Done.
  Every task has an owner worker, a due time and links.
- The **CEO worker** runs at 07:00 and 13:00 Dublin time. Each run it:
  - reads the board, the queues and the health checks;
  - assigns tasks;
  - writes a five-line stand-up to the founders (in Operations > Today, plus one email a day).
- The **HR worker** runs weekly. It:
  - reviews each worker's KPIs and error log;
  - proposes charter changes as PRs;
  - flags a worker that misses targets;
  - keeps `company/roster.md` current.
- **People gates:** final submit, anything a customer sees for the first time (first CV, first letter, LinkedIn rewrite),
  refunds, deletions and switch changes always land in "Waiting for a person".
- Every worker action writes an activity row: who, what and which customer id, with no personal text in events.

### 4.4 Where workers run

- **Web-side workers** (CEO stand-up, Customer care drafts, Inbox sorting, Onboarding reminders) run on the Worker's
  5-minute and daily crons, or as Claude Code scheduled tasks that call the staff API with an automation key.
- **Heavy workers** (Scout, Tailor, Apply assistant) run in `apply-desk/` per the existing `AUTOPILOT.md` routine, on the
  founder's machine or a cloud runner.
- **Engineering, Design and QA** workers are Claude Code sessions that open PRs. They never deploy without a founder's
  written OK.

---

## 5. Voice: how every email and message must read

Applies to every customer email, WhatsApp template, dashboard message and employer email.

### 5.1 The rules

1. Write like one careful person writing to one other person. Short sentences. Plain words. Irish and UK spelling.
2. Open with the point in the first line. No "I hope this finds you well", no "We are excited".
3. One message, one purpose. Three short paragraphs at most. Lists only for steps the reader must follow.
4. Use the customer's first name once, at the start.
5. Say specific things: the role title, the company, the day. No vague praise.
6. Close with what happens next, then a plain sign-off: "Thanks, Aoife at GradHarbour" (a real, named staff member who
   approved it) or "The GradHarbour team".
7. Subject lines are 3 to 7 words, sentence case and specific. Examples: "Interview request from Stripe", "12 applications
   sent this week".

### 5.2 Banned (an automated test fails the build if any template contains these)

- Em dashes (—) and en dashes used as dashes.
- These words and phrases: "delve", "leverage", "elevate", "seamless", "unlock", "empower", "journey", "embark",
  "game-changer", "in today's fast-paced", "rest assured", "I hope this email finds you well", "we are thrilled",
  "don't hesitate to", "feel free to", "navigate the", "tailored to your unique", "at the end of the day".
- Three-item lists of adjectives ("fast, simple and effective").
- "It's not X, it's Y" sentences.
- Exclamation marks (one allowed in a congratulation for an offer).
- Emoji in emails.

### 5.3 Before and after (the weekly update)

Before (today):

```
Your GradHarbour weekly update
Confirmed applications: 4
Agent Analyst at Agent Employer · submitted
```

After (target; "Aoife" stands in for the real team member who approved it):

```
Subject: 12 applications sent this week

Hi Priya,

We sent 12 applications this week, mostly data analyst roles in Dublin. Two came back already: Fenergo wants a
30-minute call, and Version 1 said no for now.

The Fenergo request is in your dashboard with three times you can pick. Choose one and we will confirm it.

Next week we will add a few roles in Cork, since you said you are open to moving.

Thanks,
Aoife at GradHarbour
```

---

## 5A. Design reference: the frosted blue glass look (Deepak's reel, 15 Dec 2026)

Reference: Instagram reel by code.xr, "Admin Dashboard V2"
(https://www.instagram.com/reel/DfT_DWgzb9H/), studied frame by frame. Deepak: "don't change much in our website, but our
website should look like this". So keep our pages, content and flows. Change the look and the motion to this system. Never
copy their code, logo or text; build our own to the same standard.

### 5A.1 What the reference does

- **Backdrop:** one soft, deep blue gradient fills the whole window. Panels float over it.
- **Glass panels:**
  - every panel (sidebar, top bar, page canvas, cards) is frosted glass;
  - a light translucent fill over the backdrop with a strong blur, a 1 px white border at low opacity, large radii and a
    soft shadow;
  - cards sit on a larger glass "page" panel, so there are two depths.
- **Sidebar (left, its own glass panel):**
  - logo square and product name with a small subtitle ("Control center");
  - nav in short groups (Dashboard, People, Business, System), each with a small muted group label;
  - one line icon per item, and count badges on the right;
  - the active item is a filled pill;
  - at the bottom, a plan or usage bar.
- **Top bar (glass):** a wide rounded search field ("Search people, clients, requests...") with a "⌘K" key hint; then icon
  buttons; then the avatar with name and role.
- **Page header:**
  - a large semibold title ("Good afternoon, Andriy", "Finance", "Moderation") with one muted line under it;
  - on the right, one secondary glass button ("Activity log") and one primary dark pill button ("Invite an agent").
- **Content:**
  - a wide chart card: bar chart, a segmented control for 3, 6 or 12 months, and the primary action;
  - beside it, a donut or radial card with a legend;
  - then a grid of 4 KPI cards per row: an icon in a small rounded square, a big number, a label, a muted sub-line and
    sometimes a small change chip;
  - tables sit in a glass card with filter pills above them.
- **Motion (what makes it feel expensive):**
  - clicking a nav item changes the page in place: the old content blurs and fades, and the new title and cards fade up
    in a short stagger;
  - skeleton blocks show while data loads;
  - numbers count up once;
  - chart bars grow from the baseline and the donut draws round;
  - the active pill slides to the new item;
  - nothing bounces or spins.
- **Type:** one clean grotesk (Inter-like) everywhere. Big confident titles, small calm labels, tabular figures for numbers.

### 5A.2 How we apply it

| Our screen | What changes |
| --- | --- |
| Operations (`staff.html`) | Full system: glass sidebar with grouped nav and counts; top bar with search and ⌘K; greeting header ("Good morning, Deepak") with Activity log and one primary action; KPI grid; chart and donut cards; glass tables; in-place page changes with blur-fade and stagger. |
| Customer dashboard (`dashboard.html`) | Same system, simpler. Sidebar: Overview, Applications, Replies, CV, LinkedIn, Messages, Settings, with counts. The greeting header shows the customer's next step as the primary button. KPI cards: applications this week, replies, interviews, profile score. The plan bar at the bottom of the sidebar shows the service period ("Day 12 of 30"). |
| Public site | Lighter use of the system: the blue backdrop and glass cards in the hero and the services cards; the same type, buttons and motion. Real photographs stay. No dashboard chrome on marketing pages. |
| Login, fit check, booking | A single glass card centred on the blue backdrop. |

### 5A.3 Our tokens for the glass system (both themes)

- **Backdrop** (dark, default for dashboards): `linear-gradient(135deg, #0b1a3a 0%, #123a7a 55%, #1d4ed8 100%)` with a
  subtle noise texture. Light theme (public site): `linear-gradient(135deg, #eef3fb, #dbe7ff)`.
- **Glass fill:**
  - dark: `rgba(255,255,255,0.08)` for panels and `rgba(255,255,255,0.12)` for cards;
  - light: `rgba(255,255,255,0.65)`.
  - Blur: `backdrop-filter: blur(20px) saturate(140%)`.
- **Border:** `1px solid rgba(255,255,255,0.18)` dark, `rgba(15,27,51,0.08)` light.
- **Radii:** 24 px for page panels, 18 px for cards, 12 px for controls, 999 px for pills.
- **Primary button:** a dark pill (`#0f1b33` on light, `#ffffff` with `#0f1b33` text on dark). Secondary: a glass pill.
  Accent for active nav, links and charts: `#3b82f6` / `#1d4ed8`.
- **Text on glass:** contrast must still pass 4.5:1. Dashboard body text is `#eaf1ff` on dark glass. Add a solid fallback
  fill under `@supports not (backdrop-filter: blur(1px))` and under `prefers-reduced-transparency: reduce`.
- **Motion:**
  - page change 220 ms (blur 6 px to 0, opacity 0 to 1, translateY 8 px to 0);
  - card stagger 40 ms;
  - count-up 600 ms;
  - chart draw 500 ms;
  - all of it off under `prefers-reduced-motion: reduce`.
  - Animate `transform`, `opacity` and `filter` only.

### 5A.4 Rules that still apply

- Our layout rules stay: compact pages, one sideways row per card group, and "Show all N" instead of long lists. Form boxes
  carry a label only.
- Green stays only for success status. The reference's cyan tint becomes our blue.
- Performance: at most 3 blurred layers on screen at once. No blur on scrolling lists (use the solid fill there). Pages
  must stay smooth on a mid-range phone.
- Before building, read the `dashboard-knowledge` skill ("white/blue glass" direction) and make a static mock of Operations
  Overview and the customer Overview for Deepak to approve.

## 6. The phases

Each phase lists its goal, the work, its acceptance checks and who signs it off. Run them in order. Phases 1 and 6 can
run alongside 2 to 5. Each phase is one PR, or a few small ones.

### Phase 0. Tidy and unblock (half a day)

1. Retarget PR #77 (Connections) to `main`. Re-run its checks. It needs Deepak's written OK because it removes the
   account-access consent gate.
2. Close PR #70 (already live through #73). Ask Deepak about #5 and #13 (stale) and close them with his answer.
3. Ask Akshay to finish #68, #69 and #64 (CV tailoring), or give his OK for a session to finish them.
4. Close issues #47 to #51 with evidence links to #72. Keep #53 to #59 open until Phase 11 adds the evidence.
5. Raise the default daily cap from 8 to 12 (range stays 1 to 20). Update `AUTOPILOT.md` and the checks.

**Done when:** the open PR list holds only live work, and the issue board matches the truth.

### Phase 1. Brand and UI: blue, and nothing that looks AI-made

**Goal:** a calm, trustworthy blue brand that looks designed by a person for this company, built on the frosted blue
glass system in section 5A (Deepak's reference). Keep our pages, content and flows; change the look and the motion.

1. **One token source.**
   - Move every colour into one `:root` block in `harbour.css`, with a dark-mode block.
   - Remove the teal brand tokens: `--v3-teal` (69 uses), `--p-teal` (42), `--vs-teal` (19), `--v-teal`, `--gh-teal`,
     `--sky-mint`.
   - The files using the most green today are `grad-motion.css`, `hirebridge.css`, `dash-premium.css`, `site-v3.css`,
     `customer-dashboard.css` and `customer-v2.css`.
2. **The blue scale.**
   - Primary `#1d4ed8`, primary hover `#1e40af`, deep ink `#0f1b33`, link `#1d4ed8`.
   - Soft surface `#eef3fb`, line `#d6e0f0`, canvas `#f8fafc`.
   - Dark mode: canvas `#0b1220`, surface `#111a2e`, primary `#7aa2ff`.
   - Check contrast: text at 4.5:1 or more, large text and controls at 3:1 or more.
3. **Status colours stay meaningful:** green only for done/success chips, amber for waiting, red for blocked. Never green as
   a brand or background.
4. **Remove AI tells from the look** (the frosted glass system in section 5A is the deliberate exception for backdrops
   and panels):
   - no gradients on text;
   - no glows or glossy blobs;
   - no "✨ New" badges or emoji labels;
   - no uppercase tracked micro-labels, except the small muted sidebar group labels from 5A;
   - no pulsing dots;
   - no cards stacked more than two depths (page panel, then card).
   Use one radius per level, one button style, one container width and steady spacing (4/8 px scale).
5. **Type:**
   - One clean grotesk everywhere, as in the reference (for example "Inter", self-hosted), with tabular figures for
     numbers.
   - Body text 16 to 18 px.
   - At most 70 characters per line.
6. **Pictures:**
   - real, licensed photographs of Dublin workplaces and of people at work, credited in one footer line;
   - real screenshots of the dashboard;
   - no stock "AI robot" art.
7. **Copy pass on every public page:**
   - The h1 says what we do and for whom.
   - One fact on the first screen.
   - Buttons are a verb and an object ("Book an intro call").
   - Apply the voice rules from section 5 to the page copy too.
8. **Theme colour meta:** `theme-color` becomes `#f8fafc` light and `#0b1220` dark on every page.
9. **Checks to add:**
   - a script that fails if any teal or green hex is used outside the status tokens;
   - a contrast check on the token pairs;
   - screenshots at 390, 768, 1024 and 1440 px for home, services, fit check, login, dashboard and Operations.

**Done when:** the checks pass, the screenshots are reviewed by the Design desk and by Deepak, and the live site has no teal.

### Phase 2. Customer journey end to end

1. Add a **Start applications** control to the customer file.
   - It shows a pre-flight list: CV uploaded, details checklist complete, service on, job mailbox connected, LinkedIn
     route chosen, consent given.
   - Start is enabled only when every item is green.
   - It turns on the autopilot for that customer and writes an activity row.
2. Customer dashboard **Getting started** strip: the same pre-flight items from the customer's side, each with one clear
   action.
3. **Job mailbox guide:**
   - an illustrated page with steps to create a Gmail, name it, set the recovery phone, and connect it;
   - a status chip on the dashboard: Not set up, Connected, or Needs attention.
4. **Service period:** the customer sees their period's start and end, applications so far, and what renews.
5. **WhatsApp payment hand-off:**
   - The fit result email and the dashboard point to WhatsApp for prices and payment.
   - The staff "service on" action records the payment reference (text only) in the Finance log.

**Done when:** a fictional customer goes from fit check to "applications started" with no staff step except turning the
service on and pressing Start.

### Phase 3. The autopilot engine, for real

1. **Daily batch per active customer, 07:00 to 19:00 Dublin, spread through the day:**
   1. Scout runs on the job sources and dedupes against everything already sent (90-day employer rule).
   2. Screen keeps roles that match the customer's target roles, location, salary floor, permission and languages.
   3. Tailor writes the CV, and the cover letter where the advert asks for one. The fact guard compares every claim with
      the customer's master profile; nothing new is invented. The ATS score must be 85 or more, otherwise the role is
      skipped with a reason.
   4. Resume QA checks each CV: format, length, contact line, no placeholder text, spelling.
   5. Route:
      - email apply: from the job mailbox, attachment, human-sounding note;
      - company portal: cloud apply, paused at any sign-in, code or CAPTCHA, final submit approved by a person;
      - job board: by hand only, a task for a person.
   6. The proof (sent email, confirmation page or screenshot) is stored against the application.
2. **Volume:** 12 a day per customer by default, never above the customer's cap. Never two applications to the same
   employer and title within 90 days.
3. **Browser provider for cloud apply:**
   - Compare two or three hosted browser services on cost per hour, Ireland/EU data location, live-view support and
     terms.
   - Write the adapter behind the existing `applydesk-cloud.mjs` interface, with a stub for tests.
   - Turning on `cloudLive` and spending money both need the founders' written OK.
4. **Health:**
   - Each customer gets a daily line: sent, skipped (with reasons), waiting for a person, and errors.
   - A customer below 50% of target for two days raises a task for the Apply desk lead.
5. **Finish CV tailoring quality** (PRs #68, #69): a complete fictional CV scores 85 or more truthfully. A thin CV
   triggers a "we need more from you" checklist for the customer instead of padding.

**Done when:** a fictional customer receives 12 tailored, QA-passed applications a day for 5 days in the test runner, with
proof for each and no duplicates. A real pilot customer runs only after the founders' written OK.

### Phase 4. LinkedIn optimisation

1. **Audit:** the customer pastes their profile text, or exports their LinkedIn profile as a PDF (a profile export, not a
   scrape). A 100-point score covers headline, about, experience bullets, skills, featured section and photo/banner
   checklist.
2. **Rewrite:**
   - headline (3 options), about section, top 3 roles' bullets in X-Y-Z form, and 20 skills;
   - all grounded in the master profile, with the fact guard on.
3. **Delivery:**
   - The customer reviews it in the dashboard and approves, edits or asks for changes.
   - Route a: they paste it in with copy buttons.
   - Route b: a team member makes the edits by hand with the customer's access consent.
   - No automation on LinkedIn.
4. **After:** the score is shown again, and the dashboard shows the before and after.

**Done when:** the flow works for a fictional customer, and every rewritten line traces back to a fact in the master
profile.

### Phase 5. Job inbox and employer replies

1. **Two ways to connect the job mailbox:**
   - **a) Google consent** (built: `job-mailbox.mjs`). Usable for a handful of test users now. For all customers it needs
     Google verification of the restricted Gmail scopes and the CASA assessment. Founder decision on cost.
   - **b) Forwarding:**
     - The customer sets their job Gmail to forward everything to `<id>@in.gradharbour.com`.
     - Cloudflare Email Routing hands it to the Worker's `email()` handler, which stores it as an employer message.
     - No restricted scope is needed.
     - Sending from the job address then needs Gmail's "Send mail as" with our SMTP, or the reply goes from a
       GradHarbour address on the customer's behalf. Decide in the design step.
2. **Sorting:**
   - Each message is classed as interview, assessment, recruiter question, rejection, offer, auto-acknowledgement, or
     other.
   - Confidence below 0.8 goes to a person.
   - The class and the matched application are stored; personal text stays in the message store, never in events.
3. **Customer update:**
   - The dashboard timeline updates within 15 minutes.
   - The customer gets an email (and a WhatsApp template if opted in) written to section 5.
   - Interviews come with proposed times from the customer's calendar preferences and a draft reply that waits for the
     customer's OK.
   - Rejections are batched into the weekly letter unless the customer asked to hear each one.
4. **Employer replies we draft** (scheduling, document requests) always wait for the customer's or a person's approval.

**Done when:** in the test runner, 20 sample employer emails (fictional) are sorted correctly, and each one shows up on the
dashboard and in one customer email.

### Phase 6. Communications rewrite (human voice)

1. Write `docs/VOICE.md` from section 5. Add `server/check-voice.mjs`, which loads every template and fails on any banned
   item from section 5.2.
2. Rewrite every customer email in `funnel-emails.mjs`, `customer-services.mjs`, `crm-booking.mjs`, the weekly update and
   the account code emails to the voice rules. Keep the facts and legal lines; cut the lists.
3. Rewrite the weekly update as the letter in section 5.3. It is built from real numbers and real events, with one
   specific next step.
4. **WhatsApp:**
   - Approved Meta templates for: service on, applications started, interview request, weekly summary.
   - The first-contact reply says it is an automated assistant and offers a person.
5. Every email carries plain text and simple HTML (no heavy layout). From "GradHarbour <hello@...>", with replies routed to
   the support inbox.

**Done when:** `check-voice` passes, and Deepak reads 10 random emails and cannot tell they were drafted by AI.

### Phase 7. The AI company layer

1. Create `company/` in the repo:
   - `roster.md`;
   - one charter per worker in `company/workers/`;
   - `rhythms.md` (who runs when);
   - `gates.md` (what always needs a person).
2. **Company board in Operations:**
   - a task table (migration adds `company_tasks`) with an owner worker, status, due time, links and "needs person";
   - a staff API for workers using automation keys.
3. **CEO worker:**
   - the 07:00 and 13:00 runs, assignment rules, and the stand-up note in Operations > Today;
   - one founder email a day, in the section 5 voice.
4. **HR worker:**
   - a weekly review of KPIs per worker and a roster update;
   - proposed charter changes as PRs, never self-merged.
5. **Quality desk:** a nightly end-to-end run (Phase 11) whose results are posted to the board.
6. **Cost guard:**
   - each worker has a monthly token and service budget;
   - the CEO worker stops a worker that passes 80% and asks a founder.

**Done when:** for 3 days in a row, every task on the board has an owner, the stand-up arrives, and nothing a customer sees
skipped a gate.

### Phase 8. Operations upgrades

Build every view below in the section 5A system: glass sidebar with grouped nav and counts, search with ⌘K, greeting
header, KPI grid, in-place page changes.

1. **Today:** founder stand-up; customers needing a person; approvals waiting (final submits, first CVs, LinkedIn
   rewrites); health warnings.
2. **Company board** view and filters by desk.
3. **Reporting:**
   - applications per customer per day, reply rate, interview rate;
   - time from reply to customer email;
   - per-worker KPIs, and cost per customer.
4. **Founder controls:** every switch with who changed it and when, behind the existing owner-only settings.

### Phase 9. Customer dashboard upgrades

Same section 5A system as Operations, simpler (see the table in 5A.2).

1. **Timeline:** every application with role, company, date, the tailored CV used, the cover letter, the proof and the
   status.
2. **Replies:** each employer reply in plain words, with the next step and buttons (pick a time, approve the draft).
3. **LinkedIn:** before and after, and what is still to do.
4. **Messages:** one thread with the team; response time shown honestly.
5. **Settings:** daily volume (within the plan), pause for a week, roles and locations, notification choices (email,
   WhatsApp).

### Phase 10. Reliability, security, privacy

1. Re-run the security check suite. Add rate limits to new endpoints, a CSP on new pages, and audit rows for every reveal
   of a secret.
2. **Data retention:**
   - CVs and messages kept for the service period plus 90 days;
   - then wiped by a job that writes a count, never content.
3. **Privacy requests** (export and delete) from the dashboard, run by the Compliance desk with a person's approval.
4. **Backups:** a weekly D1 export to R2, with a restore drill once a month on a local copy.
5. **Alerts:** cron missed, mail failures, Gmail token expired, provider errors. Each goes to the founders' Today view and
   one email.

### Phase 11. Testing programme

1. **Nightly end-to-end run with a fictional customer, fully stubbed:**
   - fit check, account, set-up, service on, Start, 12 applications;
   - 5 fictional employer replies, the weekly letter, renewal.
   It posts its result to the Company board.
2. **Browser tests at 390 and 1440 px** for every customer and staff screen (Playwright, all traffic stubbed).
3. **Acceptance evidence** for issues #53 to #59, recorded in `QA_TEST_PLAN.md`, then the issues are closed.
4. **Pilot:** one real customer who agreed to be the pilot, with the founders' written OK. For 2 weeks, every final submit
   is approved by Deepak or Akshay.

### Phase 12. Launch

1. **Founder items done** (section 7).
2. **Switches on, in order, each with a written OK in its PR:**
   1. `teamDecidesLive`;
   2. `accountAccessLive` (if still used after #77);
   3. `cloudLive`;
   4. `GRADHARBOUR_SUBMISSIONS_ENABLED`.
3. **Launch day:**
   - the live checks run twice;
   - the Today view is watched;
   - the CEO worker reports at 13:00 and 18:00.
4. **First month:** weekly review of reply rate, complaints, costs and worker KPIs. The HR worker proposes changes.

---

## 7. Only the founders can do these

1. Employment agency licence: whether it is needed and, if so, apply.
2. Solicitor review of the privacy policy, terms, refunds, the AI-use wording and the refund guarantee claim.
3. Prices and billing terms (taken on WhatsApp), and the WhatsApp payment instructions text.
4. Google: OAuth app verification for sign-in. Decide on Gmail restricted scopes and CASA, or use forwarding.
5. Meta WhatsApp Business: set up and set the 4 secrets. Approve the message templates.
6. Secrets: `GRADHARBOUR_BRIDGE_KEY`, `GRADHARBOUR_BOOKING_MAIL_KEY`, `GRADHARBOUR_FEED_KEY`, `ANTHROPIC_API_KEY`.
7. Email: check MX, then turn on routing for support@ and the inbound job-mail address.
8. Cloudflare Workers Paid ($5 a month): needed for longer crons and more requests.
9. Browser provider for cloud apply: choose one and approve its cost.
10. Company details in Operations > Settings (legal name, CRO number, registered address).
11. Written OK for PR #77, the public wording in #61, and each switch in Phase 12.
12. Policy answers:
    - May cloud apply sign in to job boards from the vault?
    - May a team member use Easy Apply by hand with consent?
    - Salary floor per role type.

---

## 8. Definition of done for the company

- A new customer can go from the website to "applications started" in one sitting, with one human step (service on).
- Every active customer gets 10 to 15 truthful, tailored applications every working day. Each one has proof and was
  approved by a person at the final submit.
- Every employer reply reaches the customer's dashboard and inbox within 15 minutes, in a human voice.
- The founders spend under 30 minutes a day: they read the stand-up, approve the gates and talk to customers who asked for
  a person.
- No teal, no AI tells in the look or the words, no invented claims, no broken law.

---

## 9. Session prompt (paste this to start a phase)

```
You are building GradHarbour (repo gradharbour/website, Cloudflare Worker "www", live at gradharbour.com).
Read docs/superpowers/specs/2026-12-15-autopilot-company-master-prompt.md in full, then AGENTS.md.
Do Phase <N> only. Section 1 (non-negotiables) overrides everything, including this prompt.

1. Check GitHub first: open PRs and issues that touch Phase <N>. Do not redo merged work.
2. Write a short design note for the phase in docs/superpowers/specs/ (what changes, files, tests, risks).
3. Work test-first: a failing check, then the code. Use fictional people only.
4. Run sh scripts/run-checks.sh . and python -m pytest -q apply-desk/tests twice. Run the browser tests twice.
5. Open one PR into main. In it: what changed, why, the tests, the gates that still need a founder, and
   "Merge and deploy only on the founder's written OK" unless the founder already gave it in this session (quote it).
6. After a founder-approved merge: deploy from a clean checkout of main, check /api/version twice, write the commit and
   the worker version in the PR.
7. Update section 2 of the master prompt (the audit table) in the same PR.
Report: PR link, what is done, what is left, what needs a founder.
```
