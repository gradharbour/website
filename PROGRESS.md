# Development checkpoint · 14 December 2026

## Baseline

- Reviewed all 53 branch tips and reachable commit metadata (292 unique commits), the 16 issue records and 49 PRs available before this work. 42 PRs merged, #25 closed without merge. Open PRs were #5 (fit check), #13 (theme), #20 (CI), #61 (draft wording), #64 (Dossier evaluation) and #65 (approval policy). These counts describe the starting inventory.
- #60 directs development to `apply-desk-autopilot-design` at `9732e01`, 55 ahead and one behind `main` at `add5ba4`. The handoff records tasks 1–6, 13 and 17 as released via #46 through migration 0032. No live verification. Branch migrations include 0033 support inbox and 0034 cloud sessions.
- [Handoff](docs/superpowers/HANDOFF-apply-desk-autopilot.md) and [progress notes](docs/superpowers/progress/2026-12-13-apply-desk-autopilot.md) record tasks 14–16, 18–20 and 7 built on the branch. Task 8 at `93fddc2` awaits review. The previous paid runner is stopped. Do not restart it.
- #50 remains open. PR #61 targets the design branch and contains a documentation draft only. No submitted review was present. Keep both wording switches off. #65 remains a proposal.

## Changes for review

- #62 reproduced in Chrome. Blocked owners could not close eligible queue rows. Now show only Close for owners on the five states that allow it, preserve the reason, confirmation and server checks. No change to privileges.
- #66 reproduced against the stub. An approval with the global switch absent returned 200. Recheck both the global and cloud switches on final approval. Disabled cases return 409 without a provider submission.
- Windows Python lacked the Dublin timezone database. Added a Windows-only tzdata dependency. See [QA results](QA_TEST_PLAN.md).
- #63 still open. Server sessions and the mock tests do not provide the phone UI or provider integration. No production operations, customer import, external mail or employer submission.

## 15 December 2026: knowledge library, stage 1a gaps

- Branch `claude/knowledge-gaps-f65245`, with `main` merged up to `89fbfd1` (#93). Plan: [knowledge gaps](docs/superpowers/plans/2026-12-15-knowledge-gaps.md). No migration.
- Built: code facts and their hash, one service catalogue, shared copy rules, the stricter publish gate, support hours, templates merged with the library, `GET /api/agent/knowledge`, one home for the WhatsApp number, and the drift check with its allowlist.
- Needs a founder's written OK before merge: the agent route, the template merge and the new publish rules.
- Evidence: all 41 checks in `checks.yml` passed twice locally. The new Operations panels were not opened in a browser.
- Left for later: pages read from the library (stage 1b; every place is marked `1b` in `server/knowledge-drift-allow.json`), the assistant handing over on changed facts, and removing the Templates panel.

Update this checkpoint with branch, commit, test evidence, open questions and PR after each handoff. Keep issue status on GitHub authoritative.

## 17 December 2026: customer detail pool

- Branch `feat/customer-pool`, migration `0046_customer_pool.sql` (add-only). Merges after #110 (0044, 0045).
- One checked pool of facts per customer: roles and bullets, projects, skills, credentials, answers, preferences, identity. Source and status on every fact; staff confirm, edit or reject in Operations > Customers > Detail pool; customers read it in Profile.
- Apply Desk: `pool.py` (pull, import-cv, migrate, picks, push-picks), `applydesk/pool.py` (`pick_for_job`, `number_flags`, `to_record`), tailor prep/build/cover use the pool when it has confirmed facts. Checks: `server/check-customer-pool.mjs`, `apply-desk/tests/test_pool.py`.
