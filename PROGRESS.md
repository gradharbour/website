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

Update this checkpoint with branch, commit, test evidence, open questions and PR after each handoff. Keep issue status on GitHub authoritative.
