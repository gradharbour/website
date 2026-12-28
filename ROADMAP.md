# ApplyJet roadmap

**The plan of today is [docs/AUTO-APPLY.md](docs/AUTO-APPLY.md)** (28 December 2026). What follows is older.

Written on 14 December 2026. What was done since then stands in [PROGRESS.md](PROGRESS.md); the open issues on GitHub say what is left.

Use [#60](https://github.com/gradharbour/website/issues/60) and the [implementation plan](docs/superpowers/plans/2026-12-13-apply-desk-autopilot.md). Check GitHub for changes before starting.

1. Review the #62 and #66 regressions and finish #47 (Task 8). Verify the customer panel, cross-view updates and simultaneous takes with independent local sessions. Resolve #55's admin permission wording with the owners. Keep server authorization intact.
2. Scope #63 against #59. Build a mock-only mobile flow for start, live view, human handoff, continue, review and reject. Confirm rejection closes the intended role as well as the session. Preserve owner and holder checks, recheck eligibility and both switches, and never automate a human challenge. The provider adapter and any paid plan need separate review.
3. After #47, implement #48 (Task 9) including writing answers during preparation and using profile languages first. Then #49 (Task 10) covers per-customer routines and a fictional local dry run. Never use a real person's folder for QA.
4. In parallel, review #50 via draft PR #61. Require written wording approval before implementation. Keep teamDecidesLive and accountAccessLive off. Review #64 separately as an evaluation. Resolve #65 independently of the release.
5. Finish #51 (Task 12) after 8–11 integrate. Repeat the full suite and review tasks 7, 18, 19 and 20, migration ordering and reconciliation with main. Keep #53–59 open until their remaining acceptance checks have evidence.
6. #52 is owner work before a release. Confirm vault provisioning, MX and mail routing, OAuth, billing, licensing, provider costs and policy decisions. Follow [release guidance](docs/RELEASE.md) and obtain explicit written approvals. No release is scheduled.
