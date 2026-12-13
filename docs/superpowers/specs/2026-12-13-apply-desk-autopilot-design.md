# Apply Desk autopilot: one button per customer, a cloud run every 2 hours

Status: approved by Deepak (13 Dec 2026), updated the same day for "the team decides". Nothing here is built yet.

## Why

GradHarbour's main promise is that we apply to jobs for the customer. The mechanism already exists as Apply Desk
(`apply-desk/`, built from Deepak's own 8-layer job-hunt workflow), but it only runs when a team member opens Claude
Code on a team computer and runs each step by hand for one customer. Deepak wants his full job-hunt mechanism working
for every paying customer, started with one button, running on its own.

## Goals

1. **A button per customer.** On every customer with a live paid service (Customers list and the customer file):
   **Start Apply Desk** / **Pause Apply Desk**, with a plain state: *Ready to start*, *Missing CV*, *Needs consent*,
   *Running*, *Paused*, *Service ended*.
2. **A cloud run every 2 hours** (Deepak's choice, like his own "Daily job hunt" routine) that, for every customer
   with Apply Desk running:
   1. **Search**: finds new roles from all of Deepak's sources (below), filtered by the customer's form (roles,
      locations, seniority, work mode, exclusions, permission wording) and de-duplicated against what they already have.
   2. **Read the advert**: must-haves, years, languages, location, salary, apply route, and whether the route needs a
      person (sign-in, account, CAPTCHA).
   3. **Write the CV**: resume prompt v5 + house rules, true facts only, humanise step, then ATS Hound. Rebuild until
      the fit is 85+ and ATS 85+ (aim 90+), else drop the role.
   4. **Put it on the dashboard**: match + tailored CV + score go to the customer through the agent link, as today.
   5. **Track email**: reads replies in the customer's connected application mailbox, sorts them (interview,
      rejection, information request, other), records them on the application and alerts the customer and the team
      for the important ones.
3. **The team decides** (Deepak, 13 Dec 2026: "no need for customer approval for jobs, we take decisions all in the
   backend team"). For customers who gave a standing OK (below), a team member approves each role and CV in the Apply
   queue; the customer is not asked per job and sees the role, the CV and the application on their dashboard.
   Customers without that standing OK stay on approve-each-job, as today.
4. **Apply queue** (Operations): every role ready to apply (team-approved or customer-approved), with the apply route and everything pre-filled.
   Portals with no human check can be submitted by a team member in one step; portals with a human check are marked
   so the team member does the check and the final Submit. Each queue item shows how long it has waited.
5. **Follow-up**: a reminder 7 days after applying with no reply (task for the team, note to the customer).
6. **Visibility**: per customer, last run, roles found, CVs built, average ATS, applied this week vs goal, replies;
   and across customers, how many applications needed a person.

## Non-goals and anti-goals

- **No getting past human checks.** Nothing solves, skips or outsources CAPTCHAs, one-time codes, sign-ins or account
  creation. Those stay with a person. This is a hard line: it breaks portal terms and puts customers' applications
  and details at risk.
- **No software submitting on job boards** (LinkedIn Easy Apply, Indeed Apply and similar): their terms forbid bots
  and extensions. Changed by Deepak 13 Dec 2026: job-board roles ARE applied, but by a team member by hand, signed in
  to the customer's own LinkedIn or Indeed account, after the customer's written OK (see "Job boards").
- **No sending without an approval on record** of the role and that exact CV (the platform ties approval to a CV
  version): either the customer's own, or a named team member's under the customer's standing OK. No approval is ever
  made by the cloud run itself; a person in the team presses Approve.
- **No team decisions without the customer's standing OK.** It is a fourth consent, recorded with who took it, when,
  and how (form, email, call note). Without it the customer keeps approving each job.
- **No new public wording live without Deepak's written OK.** Terms, FAQ, homepage, Services and Data privacy today
  say "We submit only the applications you select or approve in your dashboard." The new wording is drafted in the
  pull request and goes live only on his written OK. Until then the team-decides switch stays off for everyone.
- `GRADHARBOUR_SUBMISSIONS_ENABLED` stays `false`; the server engine's automatic sending is untouched.
- No facts on a CV that the customer has not confirmed. No visa, permission, nationality or date of birth on a CV.
- Never email employers as the customer; never sign in to the customer's personal accounts.

## Constraints

- Customer files (record, base CV, answers) never go in a repo. Today they live in `apply-desk/clients/<id>/` on a
  team PC; the cloud run cannot use that folder.
- The cloud run signs every call with its own agent key (`gha_…`), created by the owner in Operations > Team > Agents
  and stored only in the cloud environment's secrets. One lease per person per step, as today.
- Work only for customers the roster returns: application service on, live paid service covering the step, no
  deletion request (`GET /api/agent/roster` already enforces this).
- Every change lands in the activity log, as all agent-link writes already do.
- Credits: the run must cap work per customer per day (default 8 tailored CVs, Deepak can change it) so a large
  customer list cannot run up costs.

## Approaches considered

| | Approach | Trade-off |
|---|---|---|
| A (chosen) | **Claude Code cloud routine every 2 hours** on the `gradharbour/website` repo, running Apply Desk's scripts in "cloud mode" and reading each customer's facts from the website through the agent link. | Runs with the PC off, same tools Deepak already uses; needs the customer's facts on the website, not in local folders. |
| B | Run Apply Desk on Deepak's PC with a Windows scheduled task. | Simplest, but stops when the PC is off. Rejected by Deepak. |
| C | Rebuild search and CV writing inside the Cloudflare Worker. | No AI coding agent per run, but it would re-implement Apply Desk's truth check, prompt v5 and ATS loop in a new place and lose the Claude Code tooling. Too big, too risky. |

## How it fits together (A)

```
Operations button ──> application service + autopilot switch (website DB)
                                   │
           every 2 h: cloud routine (Claude Code, repo apply-desk/)
             1. GET /api/agent/roster  → customers running
             2. per customer: GET /api/agent/people/:id  → form, record, matches, applications
                + GET base CV (new)    → facts for the truth check
             3. find → read → tailor (prompt v5, humanise, ATS Hound) → PUT /api/agent/cv + sync match
             4. read mailbox replies (server side, see below) → records on the application
             5. write run summary (new) → Operations shows last run per customer
                                   │
  team member approves (standing OK) or customer approves on dashboard
                                   ─> Apply queue (Operations) ─> team member submits in Chrome
```

### New on the website

1. **Autopilot switch**: a per-customer flag (new table `applydesk_autopilot`: candidate_id, on/off, daily cap,
   changed_by, changed_at, version), separate from the customer's own application-service permission. **Start** is
   refused unless the application service is on (CV uploaded + the three consents given), a covering paid service is
   live, and the customer's facts are filled; the button explains what is missing. Roster gains `autopilot: true|false`.
2. **Customer facts for the cloud run**: the customer form already holds experience, skills, facts, LinkedIn, roles,
   locations and exclusions. Add `GET /api/agent/people/:id/cv` (the base CV the customer uploaded, agent key only,
   logged) so the run can build the truth record from the form + CV. The run never stores them in the repo.
3. **Run log**: `POST /api/agent/runs` with per-customer counts (found, dropped and why, CVs built, average ATS,
   errors). Shown on the customer file and a new "Autopilot" panel in Operations.
4. **Apply queue**: a view over approved, not-yet-applied matches with apply route, "needs a person" reason
   (CAPTCHA / sign-in / account / unknown), CV link and wait time. Team members take an item (the existing `apply`
   lease), submit in Chrome, and log the confirmation (existing application record).
5. **Team approval**: in the Apply queue a team member with Operations rights presses **Approve for customer** on a
   role. Allowed only when the customer has the standing OK, the role has a tailored CV, and the job is still open.
   It sets the same approval the customer's own button sets (so every existing rule about CV versions still holds)
   and records which team member decided. A **Decline** button removes the role.
6. **Standing OK (fourth consent)**: on the customer file, a team member records the customer's written OK
   ("our team chooses the roles and applies without asking each time") with the channel and a note; it can be
   withdrawn at any time, which returns the customer to approve-each-job. Shown on the Apply Desk control.
7. **Follow-up reminder**: the 5-minute automation tick creates a team task 7 days after an application with no
   recorded reply.

### The process, step by step (Deepak, 13 Dec 2026: "make it clean workable process")

Every role has exactly one state, one owner and one next action. The Apply queue and the customer file show the same
state names.

| State | Who acts | Next action | Time limit |
|---|---|---|---|
| **Found** | cloud run | read advert, check route, write CV | same run |
| **Dropped** | nobody | none (reason kept: fit, ATS, closed, job-board only, duplicate) | |
| **Ready to decide** | team (standing OK) or customer | Approve or Decline | 24 h, then reminder |
| **Ready to apply** | team member who takes it | open portal, submit | 24 h, then reminder |
| **Needs a person** | team member | do the human check, submit | 4 h reminder, 24 h to owner |
| **Waiting on customer** | customer | send the code or confirm the detail the portal asked for | 24 h reminder, 72 h back to team |
| **Applied** | system | track email; follow-up at 7 days with no reply | 7 days |
| **Reply** | team | act on interview, info request, rejection | interview and info request: 4 h |
| **Closed** | nobody | none | |

A role moves only forward, except Waiting on customer, which returns to Needs a person when the customer answers. A
team member always takes an item before working on it (the existing `apply` lease), so two people never work on the
same role.

### Notifications when a person is needed

"Needs a person" means the portal asks for a CAPTCHA, a sign-in, a new account, a one-time code, or something the
run could not read. We never get past these by software; we tell a person straight away.

1. **Team, in the app**: the Apply queue tab shows a red count of Needs a person items and their reason; the item sits
   at the top, oldest first.
2. **Team, as a task and email**: each Needs a person item creates one staff task, assigned to the Apply Desk owner
   (setting, default the site owner), due the same day, with the customer, role, reason and a link to the queue item.
   The task email goes out through the existing task-assigned email. One task per item, never repeated.
3. **Reminders**: still not taken after 4 hours, the assignee gets a reminder; after 24 hours the owner does too.
4. **Automations**: a new Workflow event, *Apply Desk needs a person* (filter by reason), so Deepak can add his own
   rules (another email, a webhook) without code.
5. **Customer, only when the check is theirs**: when the portal sends a code to the customer's own email or phone,
   the team member presses **Ask the customer**. The customer gets one email (and a dashboard notice) naming the
   employer and what is needed, and the role moves to Waiting on customer. Never a code by WhatsApp or chat;
   customers reply through their dashboard. Reminder after 24 hours; after 72 hours the role goes back to the team to
   decide.
6. **Run problems**: a cloud run that fails for a customer three runs in a row (no CV text, form missing, errors)
   creates one task for the owner.

### Deepak's agents do the steps (13 Dec 2026)

The cloud run uses Deepak's own job-hunt agents (job-hunt-cloud: coordinator, scout, screener, resume-writer,
resume-qa, ats-hound, cover-letter-writer, tracker, inbox-monitor, apply-assistant), copied into `apply-desk/` and
changed to work on one customer's folder at a time, with that customer's facts only. The tracker writes to the
website, not a local file. The apply-assistant is what a team member uses from the Apply queue; it stops at every
login, code or CAPTCHA, which makes the item "Needs a person".

### Many customers at once, no mixing (Deepak, 13 Dec 2026)

Each run works on several customers in parallel (default 4 at a time, setting up to 8), and team members work the
Apply queue for different customers at the same time. Data never crosses between customers:

1. **One worker per customer.** The run starts one worker per customer, each with its own temporary folder named by
   the customer id, created empty and deleted at the end. A worker refuses to start in a folder that is not empty
   or that names another customer.
2. **One customer per call.** Every agent-link call names one customer id and that customer's email; the server
   rejects any record whose match, CV or application belongs to someone else (already true for matches; extended to
   the new CV read, run summary and queue fields).
3. **Leases.** One lease per customer per step, as today: two workers or two team members can never work on the same
   customer's step at once.
4. **Checked before sending.** Before each sync, the runner checks that every record carries the worker's own customer
   id and a CV built in the worker's own folder; a mismatch stops that customer's run and raises a task.
5. **Apply queue.** Each item opens one customer's details only (name, CV, answers for that role); the customer's name
   is at the top of every action, and Mark applied records against that match only.

### Customer accounts and codes (Deepak, 13 Dec 2026)

Every application uses the customer's own email. Portals that need an account (Workday and similar) get one made
with the customer's email by the team member doing the application. The password is kept in an encrypted portal
vault on the website (its own secret key, one entry per customer and portal, Reveal only for owner/admin or the team
member applying, every save and view logged, deleted with the customer). When a portal emails a code to the
customer's connected Gmail, the Apply queue shows it to that team member for 15 minutes (each view logged, the code
is never stored). Codes by SMS go to Waiting on customer. Software never types a password or a code: a person does.
The customer's standing OK and the public wording (Terms, Data privacy) must say we make portal accounts in their
name with their email and keep those passwords encrypted.

### One job email per customer, and our own inbox (Deepak, 13 Dec 2026)

Each customer creates a new Gmail just for job applications and connects it. Every application, portal account and
code uses that address, and both the customer and the team track replies there. The backend reads the connected
mailboxes of all customers. Customer queries emailed to support@gradharbour.com reach the Worker through Cloudflare
Email Routing and become a support thread on the right customer (matched by sign-in or job email), or a new enquiry
for unknown senders; a copy goes to Deepak's Gmail.

### Email tracking

The website already reads replies from a customer's connected application Gmail (`server/job-messages.mjs`,
`jobReadReplies`): verified employer mail in tracked threads is classified and recorded, uncertain mail goes to
Operations. Today it only runs inside the server engine's processing call. The plan: call it on its own schedule
(every 60 minutes, as in Deepak's own process, from the existing 5-minute tick, no new secret) for customers with a connected mailbox, and alert the customer
and the team on interview and information-request replies. Customers without a connected mailbox get no email
tracking; the button state says so.

### Search sources (Deepak's set)

Employer boards Apply Desk already reads (Greenhouse, Lever, Ashby, Workday where public), the Dublin Startup Map job
feed, Indeed (connector), and LinkedIn job listings found through Firecrawl search (search only: Firecrawl refuses to
scrape linkedin.com, and we never sign in). Roles that only offer job-board apply go to the team with route `job-board` (see "Job boards").

### Human checks

Each role's apply route is checked when it is found. Routes that usually need no human check rank first. Routes with a
CAPTCHA, sign-in or account step are still offered to the customer, but marked "needs a person" in the Apply queue
with everything pre-filled, so the team member's part is the check and the final Submit.

## Decided by Deepak

- Cloud, every 2 hours (13 Dec 2026).
- The button lives on every customer with a paid service.
- The team decides which roles to apply for, not the customer (13 Dec 2026), for customers who gave the standing OK;
  the public wording changes only with his written OK.

## Left to the builder

- Exact table and column names, the run-summary shape, panel layout (follow the Customers and Workflow styles).
- How the routine batches customers within one run (leases already prevent double work).
- Default daily cap (8) and per-run time budget.

## What Deepak must do before it can run

1. Create an agent key for the cloud run (Operations > Team > Agents) and put it in the cloud environment's secrets.
2. Approve the routine (it uses Claude credits every 2 hours; the daily cap bounds it).
3. Connect each customer's application Gmail if email tracking is wanted for them.
4. Merge and deploy the website part (it adds a migration).
5. Approve, in writing, the new public wording for Terms, FAQ, homepage, Services and Data privacy before the
   team-decides switch is used for anyone.

## Hardening (13 Dec 2026)

A what-if review of every step and a study of auto-apply competitors added: an eligibility gate on every team
action (service ended, permission withdrawn, paused, permit expired), right-to-work answers only from the
customer's own facts (never "always Yes"), an apply pack with proof of submission and a 90-day per-employer
duplicate rule, a cloud-run watchdog, mailbox health alerts, an hourly team digest, live handling of SMS codes, a
weekly customer digest with honest numbers, and safeguards against instructions hidden in job adverts. Details:
plan Tasks 17-19 and the "Hardening" section. Open questions for Deepak: employment agency licence, Google OAuth
verification, billing terms.

## Job boards: LinkedIn Easy Apply and Indeed Apply (Deepak, 13 Dec 2026)

Deepak: "we use linkedin apply (easy apply) and indeed apply and everywhere possible". He chose that a team member
clicks, not the customer.

- The cloud run finds the role, tailors the CV and prepares the answers exactly as for a company portal. The route is
  `job-board` (not dropped). It moves to Ready to apply / Needs a person like any other role and counts in the daily cap.
- Software never clicks Easy Apply or Indeed Apply, never fills those forms and never signs in. A team member signs
  in to the customer's own LinkedIn or Indeed account, with the password from the vault, and submits by hand.
- Before the team may sign in to a customer's LinkedIn or Indeed, the customer gives a separate written OK
  (consent `gradharbour-account-access-v1`, in the details checklist, with the risk stated: LinkedIn and Indeed may
  ask for extra checks or restrict an account used from another device). Without it, job-board roles go to Waiting
  on customer with an "Apply now" card so the customer clicks themselves.
- Vault rows for linkedin.com and indeed.com use the customer's own login email for that site (the one exception
  to "job email only"). New-device and two-step checks are Needs a person reason `code`: email codes come through
  Task 14 when they arrive in a connected mailbox, otherwise the team calls the customer live.
- Limits: at most 8 applications a day in total (job boards included) and no more than 5 job-board applications a
  day per customer, to keep account activity normal. Each sign-in is audited ("Signed in to LinkedIn for <customer>").
- Public wording (Task 11) tells customers plainly that we use their LinkedIn/Indeed account by hand with their OK,
  and what the risk is. Needs Deepak's written OK like the rest of the wording.

### LinkedIn uses the customer's personal email (Deepak, 13 Dec 2026)

A customer's LinkedIn account is on their personal email, not the job Gmail. Plan:

1. Sign-in: the vault row for linkedin.com holds the personal login email (already allowed, Task 13).
2. Replies: in onboarding the customer adds the job Gmail to LinkedIn as a second, confirmed email (LinkedIn sends
   the confirmation link to the job Gmail; the customer clicks it). On every Easy Apply form the team member picks the
   job Gmail as the contact email, so recruiter emails land in the job Gmail and the mail tick tracks them (Task 6).
   Checklist item (Task 16): "Job email added to LinkedIn" (done / missing), ticked by the team after a test.
3. Sign-in codes: LinkedIn sends new-device codes to the primary (personal) email, which we never read. The role goes
   to Needs a person reason `code` with "Ask the customer for the LinkedIn code". The customer types the code into a
   one-time "Code for our team" box on their dashboard; only the team member holding that role sees it; it is kept
   in memory/KV for at most 10 minutes, never written to D1, never in support messages, email, WhatsApp or chat;
   the customer gets a dashboard alert and an email (no code in it) asking them to open the dashboard. Optional: the
   customer may make the job Gmail their primary LinkedIn email, then codes are read through Task 14 instead.
4. LinkedIn messages: recruiter InMail and Easy Apply status notices go to the personal email and LinkedIn inbox,
   which we do not scrape. The team member checks the customer's LinkedIn inbox whenever signed in to apply and
   records any reply by hand ("Add update"). The customer may add a Gmail filter forwarding mail from
   linkedin.com to the job Gmail (optional, guided in the checklist); forwarded mail is then tracked like any other.
5. Indeed: recommend the customer creates (or moves) their Indeed account on the job Gmail, so Indeed Apply
   confirmations, employer messages and codes all reach the tracked inbox. If they keep a personal-email Indeed
   account, the same rules as LinkedIn (2-4) apply.

Owners: Task 14 (dashboard code box, 10-minute expiry, taker-only view, audit "LinkedIn code shown to <member>"
without the code), Task 16 (checklist items: job email added to LinkedIn, Indeed on job email, optional forward
filter), Task 18 (apply pack shows "Use <job Gmail> as the contact email"; "Add update" by hand for LinkedIn
messages).
