# Apply Desk autopilot: one button per customer, a cloud run every 2 hours

Status: draft for Deepak's approval (13 Dec 2026). Nothing here is built yet.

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
      the fit is 85+ and ATS 80+ (aim 90+), else drop the role.
   4. **Put it on the dashboard**: match + tailored CV + score go to the customer through the agent link, as today.
   5. **Track email**: reads replies in the customer's connected application mailbox, sorts them (interview,
      rejection, information request, other), records them on the application and alerts the customer and the team
      for the important ones.
3. **Apply queue** (Operations): every role the customer approved, with the apply route and everything pre-filled.
   Portals with no human check can be submitted by a team member in one step; portals with a human check are marked
   so the team member does the check and the final Submit. Each queue item shows how long it has waited.
4. **Follow-up**: a reminder 7 days after applying with no reply (task for the team, note to the customer).
5. **Visibility**: per customer, last run, roles found, CVs built, average ATS, applied this week vs goal, replies;
   and across customers, how many applications needed a person.

## Non-goals and anti-goals

- **No getting past human checks.** Nothing solves, skips or outsources CAPTCHAs, one-time codes, sign-ins or account
  creation. Those stay with a person. This is a hard line: it breaks portal terms and puts customers' applications
  and details at risk.
- **No job-board auto-apply** (LinkedIn Easy Apply, Indeed Apply and similar): their terms forbid it. Employer
  portals only, as Apply Desk already rules.
- **No sending without the customer's approval** of the role and that exact CV (the platform ties approval to a CV
  version). Fully hands-off submitting would need new customer terms and Deepak's written legal OK; it is out of scope.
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
  customer approves on dashboard ─> Apply queue (Operations) ─> team member submits in Chrome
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
5. **Follow-up reminder**: the 5-minute automation tick creates a team task 7 days after an application with no
   recorded reply.

### Email tracking

The website already reads replies from a customer's connected application Gmail (`server/job-messages.mjs`,
`jobReadReplies`): verified employer mail in tracked threads is classified and recorded, uncertain mail goes to
Operations. Today it only runs inside the server engine's processing call. The plan: call it on its own schedule
(every 2 hours, from the existing cron, no new secret) for customers with a connected mailbox, and alert the customer
and the team on interview and information-request replies. Customers without a connected mailbox get no email
tracking; the button state says so.

### Search sources (Deepak's set)

Employer boards Apply Desk already reads (Greenhouse, Lever, Ashby, Workday where public), the Dublin Startup Map job
feed, Indeed (connector), and LinkedIn job listings found through Firecrawl search (search only: Firecrawl refuses to
scrape linkedin.com, and we never sign in). Roles that only offer job-board apply are skipped.

### Human checks

Each role's apply route is checked when it is found. Routes that usually need no human check rank first. Routes with a
CAPTCHA, sign-in or account step are still offered to the customer, but marked "needs a person" in the Apply queue
with everything pre-filled, so the team member's part is the check and the final Submit.

## Decided by Deepak

- Cloud, every 2 hours (13 Dec 2026).
- The button lives on every customer with a paid service.

## Left to the builder

- Exact table and column names, the run-summary shape, panel layout (follow the Customers and Workflow styles).
- How the routine batches customers within one run (leases already prevent double work).
- Default daily cap (8) and per-run time budget.

## What Deepak must do before it can run

1. Create an agent key for the cloud run (Operations > Team > Agents) and put it in the cloud environment's secrets.
2. Approve the routine (it uses Claude credits every 2 hours; the daily cap bounds it).
3. Connect each customer's application Gmail if email tracking is wanted for them.
4. Merge and deploy the website part (it adds a migration).
