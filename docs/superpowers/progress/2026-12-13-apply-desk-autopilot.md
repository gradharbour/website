# SDD ledger — plan: docs/superpowers/plans/2026-12-13-apply-desk-autopilot.md
Spec: docs/superpowers/specs/2026-12-13-apply-desk-autopilot-design.md
Branch: apply-desk-autopilot-design, start 57ebc5e

## Pre-flight
| Tasks | Shared | Finding |
|---|---|---|
| 1↔6 | applydesk_queue.state | Task 6 moves to Reply; Task 1 CHECK lacks 'reply' |
| 1↔2 | queue row on match sync | when to create row unspecified |
| 2↔3/4 | needsPerson at sync vs states | initial state with a reason unspecified |
| 3↔5↔9 | settings applydesk.teamDecidesLive / owner / parallel | storage unspecified |
| 4↔5 | move to waiting-customer | Task 4 allows move, Task 5 adds the email; consistent |
| 7↔1,3,4 | UI consumes APIs | consistent |
| 8↔3,4 | UI consumes APIs | consistent |
| 9↔2 | runner consumes agent endpoints | consistent |
| each task | own text | consistent |

Ruling: add 'reply' to applydesk_queue.state CHECK in Task 1 — Task 6 needs it — cost: none.
Ruling: agent match sync creates a queue row only for customers with autopilot running — spec scopes queue to autopilot — cost: manual Apply Desk matches not in queue.
Ruling: sync stores reason; row starts ready-to-decide; on approve goes to needs-person if reason set, else ready-to-apply — spec: decision first, then apply — cost: small.
Ruling: settings stored as one JSON row via existing settings mechanism (crmSetting/crm settings table, key 'applydesk': {owner, teamDecidesLive:false, parallel:4}); owner-only GET/PUT /api/staff/applydesk/settings in Task 3; roster carries parallel — cost: one extra route.

Task 1: dispatched (sonnet) base 57ebc5e
Ruling (Deepak 13 Dec: "i already have agents for every step"): Tasks 9-10 change. Reuse Documents/job-hunt-cloud/.claude/agents (scout, screener, resume-writer, resume-qa, ats-hound, cover-letter-writer, tracker, inbox-monitor, apply-assistant, coordinator) ported into apply-desk/.claude/agents as per-customer versions: each takes one customer folder, facts only from that folder's record.md, no Deepak facts in agent files; tracker writes via agent link; apply-assistant used by team in Apply queue (stops at login/code/CAPTCHA = needs-person). autopilot.py keeps only roster/prepare/guard/route/report glue. Edit plan+spec after Task 1 commits (avoid mixing into its commit). Cost if wrong: rework of Tasks 9-10 only.
Plan/spec updated for agents reuse: 25f4a0f. Task 1 review dispatched (sonnet).
Task 1: fix round 1 — findings: cap clears running when blocked (Important); paused derived from audit log (Important); minors: running flag exposure, race branch untested, deletion path untested
Task 1: fix round 1/5 (4 addressed, 0 open; commits 25f4a0f..d4061d6)
Task 1: minor (deferred): cap reads stored running in a separate query outside batch (version guard limits); one-liner readability at applydesk-autopilot.mjs:96
Task 1: complete (commits 57ebc5e..d4061d6, review clean)
Task 2: dispatched base d4061d6
Ruling: Deepak's 9-step process (peer session 13 Dec) folded into Task 10 port rules; mail check every 60 min not 2 h (Task 6) — his process says 30-60 min — cost: more mailbox reads. Docs commit be9f3c2.
Ruling: language rule (Deepak 13 Dec) — Task 9 owns detection; Task 2 must accept dropped.language (add to AGENT_DROPPED in Task 2 fix round or a small follow-up). Docs commit daefa9d.
Task 2: review needs fixes. Re-graded Minor→Important: non-atomic queue insert (lost role), missing audit row on runs (global constraint). Added ruling item: 'language' in AGENT_DROPPED.
Task 2: minor (deferred): agentRun accepts any existing candidate (not roster-checked), found/built optional; agentOwnsIds is guard-only (doc note); 403 per record vs batch 200 note for runner contract
Task 2: fix round 1/5 (4 addressed, 0 open; commits daefa9d..6feac29)
Task 2: minor (deferred): Run summary activity write not atomic with run insert; heal test restore ordering brittle
Task 2: complete (commits d4061d6..6feac29, review clean)
Task 3: dispatched base 4020eaa
Ruling: Deepak chose encrypted vault in GradHarbour (Task 13) + show email codes to team (Task 14); order 1-6,13,14,7-12. Task 11 wording must cover portal accounts. Docs commit 235ce89.
Task 3: review needs fixes (4 Important incl. 2 re-graded from Minor). Ruling: existing standing OK stays valid when teamDecidesLive goes off — consent given under the wording then live — cost: none known.
Task 3: minor (deferred): consent id not stored per row (wording versioning); settings audit lacks before/after; team-on after team-off overwrites consent columns (audit keeps history)
Ruling: Task 10 also ports job-hunt-cloud method docs/prompts/tools (Deepak 13 Dec 'take most inputs'), facts stripped; outreach + HQ tools excluded. Docs commit fff4f95.
Task 3: fix round 1/5 (5 addressed, 0 open; commits 235ce89..c500f4f)
Task 3: minor (deferred): autopilot view (applydesk-autopilot.mjs:53) and roster (agents.mjs:567) read team_decides without consent condition — display mismatch only
Task 3: complete (commits 4020eaa..c500f4f, review clean)
Task 4: dispatched base fff4f95
Ruling: team 'take' = new columns taken_by/taken_at on applydesk_queue (0032 not applied), POST /take and /release, take lasts 2 h; moves need the taker or owner; Tasks 13/14 'holds the apply lease' read as 'has taken a queue item of that customer' — agent leases are per agent key, not per staff — cost: small.
Ruling: Deepak 13 Dec — new dedicated job Gmail per customer (existing single job_mailboxes), mail tick reads all customers (25/tick); Task 13 loginEmail = job mailbox; Task 15 support@ via Email Routing email() handler. Order 1-6,13,14,15,7-12. Docs commit b570fe3.
Task 4: complete (commits fff4f95..11b94d1, review clean)
Ruling: Task 4 agent/system exemption from take kept — Tasks 5/6 system moves (72h return, Reply from mail tick) run without a take — cost: none, agent keys cannot reach staff routes.
Task 4: minor (carried into Task 5 dispatch, it edits applydeskMove): take/release/move don't exclude customers under deletion; take/release audit subjectId = matchId (should be candidate id); no direct applydeskTaker test; applied link by created_at
Task 5: dispatched base 11b94d1
Ruling: Task 16 application answers in profile_json (no migration); order 1-6,13,14,15,16,7-12. Docs 9e39187.
Ruling: Deepak = local test customer (details outside repo at Documents/GradHarbour Project/_test-customers/deepak-shebani), used only in Task 10 dry run on local preview. Docs 4487383.
Task 5: review needs fixes — Important: reminder head-of-line block on failed mail; budget rule skips reminders silently; internal move note emailed to customer. Fix round 1 sent to implementer a4127da82bd1c878e (FIX_BASE 4487383).
Task 5: minor (deferred): notice stored as support_messages row reads as customer message in export/support list/workflow counts; run-problem rows with no owner fill LIMIT 5 slots; queue link /staff#apply-queue?match= must match Task 8 UI
Task 5: fix round 1/5 (6 addressed, 0 open; commits 4487383..69b4bab)
Task 5: minor (deferred): reminder per-tick cap really max 4 not 10 (comment wrong); customerNote free text (UI should warn no codes); applydesk-try keys orphaned when role leaves state; needs-person w/o owner + failed 72h move not counted as tries; applydeskOwnerTask check-then-insert race; try-counter writes unaudited
Ruling: Task 7/8 staff UI must send customerNote (not note) with askCustomer — carried into Task 8 dispatch — cost: customer gets no note if missed.
Task 5: complete (commits 11b94d1..69b4bab, review clean)
Task 6: dispatched base 69b4bab
Ruling: Task 6 60-min gate is per mailbox (last read >=60 min), up to 25 due mailboxes per 5-min tick oldest first — brief's single global gate + 25 cap can't read >25 mailboxes hourly — cost: more Gmail calls per hour.
Task 6: implementer DONE_WITH_CONCERNS f6af473 (call budget ~2-3 mailboxes/tick => hourly holds for ~24-36 customers; matching by employer domain; mail/follow keys not cleared on deletion). Review dispatched (sonnet).
Competitor research done: research-competitors.md (8 weaknesses, 8 rules). Awaiting what-if review before folding into spec/plan.
Task 6: review needs fixes — Important: interview reply lost if move/task fails (no retry); call budget understated + follow-ups unbudgeted; from: filter dropped when any role on ATS host. Fix round 1 sent (FIX_BASE f6af473).
Ruling: Task 6 matches mail by employer domain + DMARC sender + date, not thread — Apply Desk applications have no Gmail thread id (team submits on portals) — cost: wrong role among two Applied at one employer (same customer only).
Task 6: minor (deferred): wrong-role attribution with 2 Applied at one employer; shared-host deny-list incomplete (adzuna, totaljobs); select-then-stamp not atomic; applydesk-mail/follow keys not cleared on deletion
Ruling: what-if review (whatif-review.md G1-G20) + competitor study folded in: new Tasks 17 (eligibility gate), 18 (apply pack, proof, 90-day dedupe), 19 (watchdog, mailbox health, digests, weekly customer digest); amendments to Tasks 6,9,10,11,12,13,14,15; spec ATS 85+. Order 1-6,17,13,14,15,16,18,19,7-12. Docs 04b34bf — cost: ~3 more tasks.
Ruling: G3 — Deepak's personal "visa = Yes" rule not ported; right-to-work answers from customer facts only; Stamp 2 part-time only; new drop reason right-to-work (Task 18) — cost: fewer applications for edge permits.
Open for Deepak (non-blocking): Employment Agency Act licence; Google OAuth verification; billing terms.
Task 6: fix round 1 extended with Important 4 (ATS senders match by company name, snippet classifier) — G14.
Task 6: fix round 1 implemented d18d3e5 (4 Important + cross-customer test); re-review dispatched (FIX_BASE f6af473).
Ruling: on Workers Free (50 subrequests/invocation) the mail tick reads ~1 busy mailbox per 5-min tick (~12/h); hourly coverage only to ~12 busy customers. Open for Deepak: Workers Paid ($5/mo) lifts the cap; budget constant should then be raised (Task 12 doc) — cost: slower reply tracking at scale on Free.
Task 6: fix round 1/5 (4 addressed, 2 open — jobReadReplies unmetered; roles 11-20 never searched (re-graded); commits f6af473..d18d3e5)
Ruling (Deepak 13 Dec): job-board roles (Easy Apply/Indeed Apply) applied by a team member by hand in the customer's own account after consent gradharbour-account-access-v1; software never clicks/fills/signs in; max 5 job-board/day inside cap 8. Amends Tasks 2(in 18),8,9,10,11,13,16,17. Docs d757f81.
Task 6: fix round 2/5 (4 addressed, 1 new Important open — row cost underestimated/no in-loop check; plus re-graded busy-inbox paging; commits d18d3e5..e66ca86)
Task 6: fix round 3 implemented 6fa63cb; re-review dispatched (FIX_BASE d757f81). Concerns: >20 roles not rotated; ~1-2 msgs/tick on Free; applydesk-seen/read-point keys not purged; row cost 12.
Task 6: fix round 3/5 (2 addressed, 0 open; commits d757f81..6fa63cb)
Task 6: minor (deferred): applydesk-seen/cursor keys unpurged + unaudited (purge job, Task 19); always-failing message pins cursor up to 30 d (cost only); backlog mailbox can take whole budget until cleared; roles beyond newest 20 not rotated; row cost 12 is measured not bound
Task 6: complete (commits 69b4bab..6fa63cb, review clean after 3 rounds)
Task 17: dispatched base 6fa63cb
Ruling: Task 17 gate covers staff actions only (system/agent moves pass so replies still record); Mark applied allowed for the current taker after a block (record reality, audited "after block"); team-decides effective = team_decides AND consent AND team_confirmed_at AND teamDecidesLive; job-board consent gate moves to Task 16 — cost: small.
Task 17: implementer DONE_WITH_CONCERNS 80355ee (tests-after, RED by revert; gate pre-check not in write SQL; confirm doesn't bump version). Review dispatched (opus).
Task 17: minor (deferred): agents skip team-consent check on decide (unreachable today); effective team-decides rule written 4x (helper); BLOCK_DELETING untested text on decide; stale page confirm; pre-check race vs pause; queueBlocked ~4 queries/customer; test comment :1263 wrong
Ruling: owners may move a blocked customer's role to closed (cleanup) — carried into Task 18 (touches applydeskMove) — cost: none. Task 16 must store visaExpiry in application_permissions.profile_json as ISO date (gate reads it).
Task 17: complete (commits 6fa63cb..80355ee, review clean)
Task 13: dispatched base 80355ee
Task 13: implementer DONE_WITH_CONCERNS 2a3f900 (bookings can't take so reveal = owner/admin/ops taker; purge from spare budget; rotation assumes old=current-1). Review dispatched (opus).
Task 13: review needs fixes — Important: reveal returns password without audit if row deleted mid-request. Fix round 1 sent (FIX_BASE 2a3f900).
Task 13: minor (deferred): board-host login email unvalidated; audit text may hold customer email when no name
Ruling (Deepak 13 Dec): LinkedIn on personal email — job Gmail added as 2nd LinkedIn email + chosen as Easy Apply contact; sign-in codes via one-time dashboard box (taker-only, <=10 min, never in D1/chat/email); team checks LinkedIn inbox by hand; Indeed account on job Gmail recommended. Owners Tasks 14,16,18. Docs 83e162f — cost: dashboard code relay is a new channel (secured, short-lived).
Task 13: fix round 1/5 (4 addressed, 0 open; commits 2a3f900..cf6b514)
Task 13: minor (deferred): reseal head-of-line stall on corrupt old rows; silent reseal skip; board-host login email unvalidated
Task 13: complete (commits 80355ee..cf6b514, review clean)
Ruling: Turnitout-Humanizer — take only metadata/invisible-char hygiene as own code in Task 10 docmeta; no AI-detector rewriting, no watermark/C2PA stripping (Deepak's never-strip-marks rule; truth check). Docs 49f9611.
Task 14: dispatched base 49f9611
RELEASE (Deepak's written OK 13 Dec "push all done to live website"): PR 46 squash-merged add5ba4 (Tasks 1-6, 17, 13 + docs at 49f9611); live DB exported to Documents/GradHarbour Project/db-backups/gradharbour-before-0032-20261213.sql; migration 0032 applied remote; deployed version 0239039a; /api/version add5ba4 clean; portal.js md5 matches. Task 14 not included.
Ruling (Deepak 13 Dec): new Task 20 cloud browser apply + phone approval (software fills ordinary fields, never passwords/codes/CAPTCHA/final submit without named person's Approve). Order 1-6,17,13,14,15,16,18,19,20,7-12. Docs 55b70e6.
Task 14: implementer DONE_WITH_CONCERNS 943de6b (Cache API is per-colo, no KV binding; card not polled). Ruling: use a KV binding APPLYDESK_CODES (TTL 600) when present, Cache API fallback; Deepak creates the namespace at deploy — carried into review/fix. Review dispatched (opus).
Task 14: review needs fixes — Critical: no KV; Important: sender scope exposes other account codes (google/linkedin), missed codes (query), account reason unreachable. Ruling: no kv_namespaces entry until Deepak creates the namespace; ask email when code/account AND (linkedin/indeed portal OR no mailbox), card always. Fix round 1 sent (FIX_BASE 943de6b).
Task 14: minor (deferred): no rate limit on customer code send; Gmail errors lose status detail
Task 14: fix round 1/5 (5 addressed, 0 open; commits 943de6b..4d1858e)
Task 14: minor (deferred): card copy says "one-time code" for account roles; card shows before a take (send 409); general-host list fixed; KV read-after-delete lag (taker/owner only)
Task 14: complete (commits 49f9611..4d1858e, review clean)
Task 15: dispatched base 4d1858e
Ruling: 0032 is LIVE since release add5ba4 — never edit it; every later schema change goes in a new migration (0033+), registered in _journal.json. Tasks 15+ dispatches say so. Task 15 amendments: DMARC for customer match, status column, loop guard, MX warning docs.
Task 15: implementer DONE_WITH_CONCERNS de93c55 (DMARC trusts topmost Authentication-Results; INBOUND_ADDRESS constant; 0033 migration). Review dispatched (sonnet).
Task 15: review needs fixes — Important: Authentication-Results not tied to mx.cloudflare.net; dmarc not bound to From; quadratic regex DoS. Fix round 1 sent (FIX_BASE de93c55).
Task 15: minor (deferred): email enquiries no rate limit/spam_status clean; rejected/loop rows keep from/subject up to 90 d; no received_at index
Task 15: fix round 1/5 (6 addressed, 0 open; commits de93c55..9b89df7)
Task 15: minor (deferred): toLowerCase offset mis-slice in inboundStrip (garbled body only); alert queued after batch (crash between loses alert email, message kept); trust assumes Cloudflare always prepends its header — verify on a real test mail after Email Routing is on
Task 15: complete (commits 4d1858e..9b89df7, review clean)
Task 16: dispatched base 9b89df7
Ruling: account-access consent text is new public wording -> gated by applydesk.accountAccessLive (default false, owner only) like teamDecidesLive; answers writer in apply-desk/applydesk/answers.py (autopilot.py comes in Task 9) — cost: job-board team route unusable until Deepak approves wording.
PAUSE PLAN (Deepak 13 Dec, weekly limit): finish Task 16 (implement + review + fixes), then STOP. Resume next at Task 18, then 19, 20, 7-12, final review. Reviews on sonnet to save usage. Task 14-16 commits not yet pushed/released (live = add5ba4).
PAUSED 13 Dec (Deepak: stop asap). Task 16 implementer stopped mid-work; partial saved as WIP commit 6fb5e61 (untested, unreviewed). RESUME: dispatch a fresh Task 16 implementer with task-16-brief.md + the amendments in the stopped dispatch (see transcript / this ledger rulings), telling it to start from WIP 6fb5e61, finish, test (RED/GREEN), and squash-ready commit; then review; then Tasks 18, 19, 20, 7-12, final review. Base for Task 16 review = 9b89df7. Unreleased: Tasks 14, 15, 16 (live = add5ba4).
RESUMED 13 Dec (Deepak: continue the build here, runner dropped). Task 16: fresh implementer dispatched from WIP 6fb5e61 (sonnet); review base 9b89df7.
Ruling (Deepak 13 Dec): build continues on the $100 API credit via Agent SDK runner (Documents/GradHarbour Project/03_ApplyDesk/autopilot-runner, sonnet-5-5, cap $90, no push/deploy). Claude Code Task 16 agent stopped, nothing committed (HEAD 6fb5e61).
Task 16: dispatched base 9b89df7 (runner, claude-sonnet-5-5)
Carry-over (Task 16 review r0): Task 9/10 prepare must call answers.write_answers(profile, folder) and the language rule must read profile['languages'] first; Task 18/19: delete details-tick:/account-access:/details-ask: automation_state keys on customer data deletion; Task 18: owner toggle for accountAccessLive in Operations settings; remove the Reusable answers textarea placeholder in dashboard.html.
Task 16: fix round 1/3 by runner (HEAD a82c9f5)
Task 16: complete (commits 9b89df7..a82c9f5, review clean after 1 fix rounds; suite: 32 PASS, 0 FAIL; pytest: 73 passed in 14.34s)
Task 18: dispatched base a82c9f5 (runner, claude-sonnet-5-5)
Task 18: complete (commits a82c9f5..d400cae, review clean after 0 fix rounds; suite: 32 PASS, 0 FAIL; pytest: 73 passed in 15.24s)
Task 19: dispatched base d400cae (runner, claude-sonnet-5-5)
Task 19: fix round 1/3 by runner (HEAD 6ee0e9a)
Task 19: fix round 2/3 by runner (HEAD a00bffa)
Task 19: fix round 3/3 by runner (HEAD b8df247)
Task 19: complete (commits d400cae..b8df247, review clean after 3 fix rounds; suite: 32 PASS, 0 FAIL; pytest: 73 passed in 14.40s)
Task 20: dispatched base b8df247 (runner, claude-sonnet-5-5)
Task 20: fix round 1/3 by runner (HEAD 48b8f89)
Task 20: fix round 2/3 by runner (HEAD d4424ba)
Task 20: complete (commits b8df247..d4424ba, review clean after 2 fix rounds; suite: 33 PASS, 0 FAIL; pytest: 73 passed in 14.50s)
Task 7: dispatched base d4424ba (runner, claude-sonnet-5-5)
Task 7: fix round 1/3 by runner (HEAD be975d3)
Task 7: fix round 2/3 by runner (HEAD f7721f1)
Task 7: complete (commits d4424ba..f7721f1, review clean after 2 fix rounds; suite: 33 PASS, 0 FAIL; pytest: 73 passed in 14.07s)
Task 8: dispatched base f7721f1 (runner, claude-sonnet-5-5)
RUNNER STOPPED 13 Dec 18:59 at Deepak's $10 cap (estimate $8.57). Done by runner: Tasks 16, 18, 19, 20, 7 complete; Task 8 implemented 93fddc2, NOT yet reviewed (runner state: review). Left: Task 8 review, 9, 10, 11, 12, final review. Resume: delete STOP, run runner.py (resumes Task 8 at review). Unreleased: 14-20, 7, 8.
DISCONNECTED 13 Dec (Deepak): API-credit runner off, api_key.txt deleted, STOP kept. Build continues in Claude Code: Task 8 review next (base f7721f1, head 93fddc2).
Task 11: Akshay prepared documentation-only wording draft for #50; both consent gates stay off, no public files changed. Pending Deepak’s written approval and independent review. No merge or deploy.
