# Akshay's QA report, round 2: checklist (10 Dec 2026)

Branch `akshay-qa-round2`, from main `057500a`. Not merged, not deployed. Every status below is from **local** tests (an
in-memory database with synthetic customers, simulated job providers and mocked mail) unless the Hosted column says
otherwise. Nothing was sent to a real person, no real slot was reserved and no live record was written.

**Refunds page first:** [desktop](2026-12-10-refunds-desktop.png) and [phone](2026-12-10-refunds-mobile.png) screenshots of
`/refunds`, with Our Interview Guarantee at the top.

Status: **Fixed** (changed in this branch), **Verified** (already right, now checked and pinned by a test), **Blocked**
(needs access, a key or a founder decision; the reason is given).

## 1. Refunds page

| # | Finding | Status | What changed | How verified (local) | Hosted / still open |
|---|---|---|---|---|---|
| 1.1 | Footer Refunds link opens `/refunds` (desktop and phone) | Fixed | Footer Explore, Legal and Contact blocks; Refunds in Legal (727a646) | Clicked from desktop and phone footer; link check | Live after deploy |
| 1.2 | Old "refunds do not depend on interview outcomes" wording removed | Fixed | Terms no longer says "We cannot promise interviews" (727a646, 2312557) | check-funnel-growth scans every legal page and email for contradicting wording | — |
| 1.3 | "Our Interview Guarantee" near the top, exact wording | Fixed | First section of `/refunds` (727a646) | Exact sentences pinned on Refunds, Terms, FAQ and home; screenshots | — |
| 1.4 | Explain support period, what counts as an invitation, how to ask through Contact, what happens next | Fixed | Four sections under the guarantee; Contact topic "Refund or cancellation" (`/contact?service=refund`) | Rendered page read in the browser; page order pinned | — |
| 1.5 | Use the agreed dates, deadlines and processing times | **Blocked: founder decision** | Proposed in the page: ask within 14 days after the period ends, decision within 5 working days, money within 14 days of the decision. `TODO(Akshay)` for the price-change rule | — | Akshay or Deepak to confirm each number in writing |
| 1.6 | Same zero-interview rule in Terms, FAQ and other copy | Fixed | Terms, FAQ, homepage questions and the fit-check follow-up email | Exact-sentence and contradiction checks | — |
| 1.7 | Screenshot of the rendered guarantee | Fixed | `docs/qa/2026-12-10-refunds-*.png` | Desktop and phone | — |

## 2. Footer and policy pages

| # | Finding | Status | What changed | How verified (local) | Hosted / still open |
|---|---|---|---|---|---|
| 2.1 | Footer layout: headings, aligned links, spacing | Fixed | Ruled blocks, two aligned columns, 44 px rows on phones (727a646) | Desktop and 375 px phone | — |
| 2.2 | Refunds, Terms, Privacy, Contact easy to find on mobile; every link opens | Verified | — | Link check: 18 pages, 71 internal links and assets, twice. Only expected answers: `/404` is the 404 page, `/staff` is 403 for a customer (its menu link is hidden for customers) | — |
| 2.3 | Homepage examples "four applications sent this week" and "three roles to approve" removed | Verified | Now pinned by check-funnel-growth | Static check | — |
| 2.4 | About and Privacy match how application data is used | Fixed | Sent only to the employer of a job the customer approves; Cloudflare, Google and Resend named (25d39e9, 2312557) | Pinned by check-funnel-growth | — |
| 2.5 | Explain the fit check's visa or citizenship questions and optional marketing emails | Fixed | Privacy sections "Why we ask about your visa and dates" and "Marketing emails" (2312557) | Read on the rendered page | — |
| 2.6 | Surface policy details that need a founder decision | **Blocked: founder decision** | Listed here | — | Legal name, CRO number and address (empty in `dist/funnel-config.js`, hidden until confirmed); how long data is kept after an account closes (`TODO(Akshay)` in data-privacy); price-change rule; PR 25's legal wording needs Deepak's written OK |

## 3. Enquiries, fit check, bookings, in-app support

| # | Finding | Status | What changed | How verified (local) | Hosted / still open |
|---|---|---|---|---|---|
| 3.1 | Contact and Help: one enquiry, one acknowledgement, one founder alert; a retry adds nothing | Fixed | Receipts and alerts keyed on the enquiry id (76464a3) | Retry and two-at-once tests | Delivery: see 6.1 |
| 3.2 | Failed, deferred or quota-limited mail visible to staff | Fixed | "Not emailed" counts in Messages (new table `mail_held_counts`, migration 0026); Settings "Recent problems" lists the last 8 failed or skipped emails and calendar events (9e9d852) | Tests; Settings list checked in the browser with stub data | — |
| 3.3 | Fit check: a repeat returns the original result, one lead, one acknowledgement | Fixed | One submission reference per set of answers (cb9620d) | Retry, two-at-once, edited answers; browser retry | — |
| 3.4 | Sensitive contact and immigration details out of persistent drafts; customer can clear the draft | Fixed | Those answers stay in the tab only; "Clear my answers"; sign-out clears it; Application Support "Discard saved progress" (cb9620d, e171114) | Tests and browser | — |
| 3.5 | Booking retry after a lost response recovers the booking, or offers Contact | Fixed | Booking reference kept until confirmed; other errors link to Contact (bc18fef) | Browser, with the first answer dropped on purpose: same booking and manage link | — |
| 3.6 | A retry makes no second booking; two customers cannot take one slot | Fixed | Same reference returns the same booking; the unique slot index stays the guard | Retry, two-at-once and another-reference tests | — |
| 3.7 | Confirmation, Calendar, Meet, reschedule, cancel | Verified (local) | — | check-crm section 8 (calendar event with Meet link, confirmation, reminder, move, cancel, tampered links). Browser: booked Mon 14 Dec 14:00, moved to Tue 15 Dec 11:30, cancelled, reloaded: stays cancelled | **Blocked:** real Calendar and Meet need the company Gmail bridge key on live and an approved test inbox (see 6.1) |
| 3.8 | Booking screen promises match what the app can deliver | Fixed | Pages promise a confirmation email only when one will be sent (daily cap 30, or no mail set up: no promise) | Mail-limit promise tests; browser texts | — |
| 3.9 | In-app support says when a question went to staff | Fixed | Dashboard says the team has it and when to expect a reply (76464a3) | Test and browser | — |
| 3.10 | Founder alert verified independently | Verified (local) | — | Queued alert job checked in tests | **Blocked:** see 6.1 |
| 3.11 | Refund requests go to staff | Fixed | "[Refund]" in the alert subject; reply within 5 working days in the receipt | Test | — |

## 4. Sign-in, dashboards, storage

| # | Finding | Status | What changed | How verified (local) | Hosted / still open |
|---|---|---|---|---|---|
| 4.1 | New signup, returning login, Google sign-in, password reset | Verified | — | check-email-login, check-google-first-login, check-application-service (Google sign-in, scope separation, sign-out) | Live sign-in needs an approved test account |
| 4.2 | Provider fallback | Fixed (tests) | A Resend timeout or redirect now tested to fall back to the company Gmail, and counted (e809adb) | check-email-login: refuse, network down, timeout, redirect | — |
| 4.3 | Customer and founder dashboards, isolation, founder permissions, revoked staff | Verified | New check-customer-isolation | Brian cannot read or delete Aoife's CV by its id; support, forms and export stay with their owner; check-staff-roles and check-service-access for permissions and revoked staff | — |
| 4.4 | CV upload, replace, export, delete with two synthetic accounts | Fixed | Export now covers every customer record and the forms sent from the same email, with no tokens or hashes (5366732) | Replace removes the old file from storage; delete removes it and a second delete says not found; mutation run (scoping removed) makes the check fail | — |
| 4.5 | Migrations | Fixed (test) | Check: no `DROP` or `RENAME` in any migration; the journal lists every file in order | check-customer-isolation | — |
| 4.6 | Backup and restore (D1) | Verified (local) | `docs/HOSTING.md` "Backup and restore": Time Travel, or an export restored into a new database (bc74368) | Local drill twice: export, restore into an empty copy, identical rows, text with quote, accent and line break, 27 migration records, 176 tables, indexes and triggers, nothing left to apply. Restoring over data refuses and changes nothing | **Blocked:** no staging; a live restore needs Deepak's written OK |
| 4.7 | R2 (CV files) recovery | **Blocked: founder decision** | Documented | — | The bucket has no backup and R2 has no undo. Accept, or add a scheduled copy to a second bucket |
| 4.8 | Dashboards on desktop and mobile, slow connection, error recovery | Fixed | Requests give up after 20–30 s (CV upload 120 s) with a plain message; customer dashboard Retry and staff Try again work after a failed first load (5366732) | Browser, twice each, with a proxy that cuts the session request; 375 px phone: no sideways scrolling on Refunds, Contact, Fit check, Book a call, Dashboard; no console errors | — |

## 5. Job automation

| # | Finding | Status | What changed | How verified (local) | Hosted / still open |
|---|---|---|---|---|---|
| 5.1 | Discovery, matching, CV and cover tailoring, approval and submission rules, duplicates, retries, receipts, interview replies, founder alerts, weekly updates, both dashboards | Verified (simulated providers) | — | check-application-service end to end | See 5.6 |
| 5.2 | Scheduler overlap | Verified (test added) | — | A second run while another holds the lease answers 202 busy and records nothing; a dead run's lease expires and the next run takes over (ebfaf11) | — |
| 5.3 | A failed job source | Fixed | The last run records which sources failed; the engine health names them (ebfaf11) | Test: "Greenhouse · Pilot Public Board" named, cleared by a clean run | — |
| 5.4 | A missed run | Verified (test added) | — | Health says "No successful worker checkpoint in the last 45 minutes" and clears on the next run (02a04b3) | — |
| 5.5 | Found during QA: with sending off, the same 8 rows were picked first on every run, so newer matches never got a turn | Fixed | Those rows wait 60 minutes (sending off) or 15 (paused in Operations) (ebfaf11) | Tests for both; mutation run (old code) fails the check | — |
| 5.6 | Hosted runner and monitoring, two consecutive runs | **Blocked** | — | — | The runner is an Apps Script timer in the company Google account (`operations/ireland-pilot-cloudflare.gs`, every 5 minutes); the health check needs `GRADHARBOUR_HEALTH_KEY`. No access from here. Founder decisions: the production scheduler (the Cloudflare cron only runs the daily cleanup and Monday updates), engine mail through the gateway only, per-job approval, catching up a missed Monday |
| 5.7 | Real employer submissions stay disabled | Verified | — | `GRADHARBOUR_SUBMISSIONS_ENABLED` is `"false"` in `wrangler.jsonc` (pinned by test); only mocked providers used | — |
| 5.8 | LinkedIn copy and the review-and-paste workflow | Fixed | Draft steps and the Profile card say we never sign in, post, message or apply on LinkedIn (ebfaf11) | Test and browser | — |

## 6. Email

| # | Finding | Status | What changed | How verified (local) | Hosted / still open |
|---|---|---|---|---|---|
| 6.1 | Website email: match each delivery to the form, booking, sign-in or weekly update | **Blocked** | — | Locally only queued jobs and bridge claims, which Akshay's rule says is not proof of delivery | Live has neither `GRADHARBOUR_BRIDGE_KEY` nor `GRADHARBOUR_BOOKING_MAIL_KEY`, so no form or booking email leaves the live site. Deepak sets them with `npx wrangler secret put`, then an approved test inbox can match each delivery |
| 6.2 | Direct Gmail webhook bound to the company mailbox; one acknowledgement in the original thread; Inbox retention | **Blocked** | — | — | There is no Gmail webhook in the repository. The company Gmail is reached by Apps Script timers (`docs/crm-bridge.gs` and `docs/booking-mail.gs`, every 5 minutes), which run in the company Google account. Checking the thread and Inbox needs that account |

## 7. Evidence

| # | Finding | Status | How verified (local) |
|---|---|---|---|
| 7.1 | Build, public-page smoke and link checks, desktop and mobile, full backend suite | Done | `node server/build.mjs`; 18 of 18 checks pass; link check twice; browser checks above |
| 7.2 | Focused regression tests for the fixes | Done | New check-customer-isolation; added cases in check-crm, check-form-details, check-funnel, check-funnel-growth, check-customer-services, check-application-service, check-email-login |
| 7.3 | Local fixtures for anything that sends, books or writes | Done | In-memory database, synthetic customers, mocked mail and providers; nothing live |
| 7.4 | Branch ready for review, not merged or deployed | Done | Pull request open, not merged |

## Before merging

- Migration `0026_mail_held_counts` used the same number as the crm-records migration; on release it became `0030_mail_held_counts` (crm-records is `0029`).
- `docs/booking-mail.gs` changed (call length from Settings): paste it into the company Apps Script project by hand.
- This branch includes PR 25's legal wording (2312557, via 74f304a), which needs Deepak's written OK.
