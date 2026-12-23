# How the GradHarbour job team works (departments, agents, hand-offs)

GradHarbour runs job applications like a small company. Each department has one job, one instruction file, and one
rulebook it follows. No department checks its own work: the next one checks it, and the Quality department checks
everyone. People and AIs (Claude, ChatGPT, Codex) use the same files, so nobody has to guess who does what.

The instruction files for the AI agents are in `apply-desk/.claude/agents/` (Claude Code loads them by name; ChatGPT
and Codex are given the same file as their instructions). The rulebooks are `PLAYBOOK.md` (applying), `CV-RULES.md`
(CVs and cover letters) and `method/` (tool details).

## Departments

| # | Department | Agent file | Does | Rulebook | Hands to |
|---|---|---|---|---|---|
| 0 | Operations (manager) | `coordinator.md` | Starts the run for each customer, keeps the order, collects reports. Never writes CVs or applies. | PLAYBOOK A, D, Z | every department |
| 1 | Job search | `scout.md` | Searches every source in PLAYBOOK B, newest first. | PLAYBOOK B | Screening |
| 2 | Screening | `screener.md` | Keeps jobs that fit (PLAYBOOK C), checks they are open, saves the advert, notes how to apply. | PLAYBOOK C | CV writing |
| 3 | CV writing | `resume-writer.md` | Writes the CV for one job from the customer's true facts. | CV-RULES 1-2 | CV checking |
| 4 | CV checking | `resume-qa.md`, `ats-hound.md` | Builds and scores the CV on the 100-point scorecard; sends back a fix list if it is under 80. | CV-RULES 4 | Cover letters or Applying |
| 5 | Cover letters | `cover-letter-writer.md` | Only when the form asks. | CV-RULES 3 | Applying |
| 6 | Applying | `apply-assistant.md` | Fills the employer's form truthfully once the role is approved; hands sign-ins, CAPTCHAs and personal questions to the customer. | PLAYBOOK E-G, U | Tracking |
| 7 | Tracking | `tracker.md` | Records every application on the platform with the exact CV file. | PLAYBOOK R, CV-RULES 5 | Quality |
| 8 | Inbox | `inbox-monitor.md` | Reads employer replies and updates the platform. | method/ | Tracking |
| 9 | Quality (QA tester) | `quality-auditor.md` | After every run, checks every department's work against its rulebook and reports what went wrong to the founders. Fixes nothing itself. | all of them | Founders |

## Order of a run
Operations → Job search → Screening → CV writing ⇄ CV checking (at most 3 rounds) → Cover letters (if needed) →
Applying (only after approval) → Tracking → Quality report.

## Who may do what
- Only Applying submits, and only for a role our team approved, following PLAYBOOK G. The customer approves no role and no CV.
- Only CV writing changes CV text. CV checking returns a fix list; it does not rewrite.
- Quality reads everything and changes nothing. Its report goes to the founders and into the run summary.
- Every department reports in the same shape: first line `DONE`, `WAITING:` or `FAILED:` with one sentence, then
  `ISSUES:` one per line.

## Changing how the company works
A founder or Akash says "change X" (a rule, a department, a step). The AI edits the right file here (this file for
departments and order, PLAYBOOK.md for applying, CV-RULES.md for CVs, the agent file for one department's steps) on a
branch, opens a pull request, merges when the checks pass, and adds a line to that file's change log.

## Change log
- 2026-12-23: First version. Departments mapped to the existing agents; new Quality department (`quality-auditor.md`).
