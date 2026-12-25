# Who does what

The work for our customers is done like in a small company. Each department has one job, one file with its steps and one page of rules. Nobody checks their own work: the next one does, and the Quality department looks at everyone. People and agents (Claude, ChatGPT, Codex) use the same files.

The steps of an agent are in `.claude/agents/`; read them with `python tools/config.py agent <name>`. The rules are `PLAYBOOK.md` (find and apply), `CV-RULES.md` (CVs and letters) and `RUN.md` (one run).

## Departments

| # | Department | Who | Does | Rules | Hands to |
|---|---|---|---|---|---|
| 0 | Operations | `coordinator`, one `client-worker` for each customer | Starts the run, keeps the order, collects the reports. Writes no CV and applies nowhere | RUN, PLAYBOOK A, D, Z | every department |
| 1 | Job search | `gradharbour/run.py start`, `scout` | Reads every open source, newest first | PLAYBOOK B | Screening |
| 2 | Screening | `screener` | Keeps the jobs that fit, checks that they are open, saves the advert, notes how to apply | PLAYBOOK C | CV writing |
| 3 | CV writing | `resume-writer` | Writes the CV for one job from the confirmed facts | CV-RULES 1 to 3 | CV checking |
| 4 | CV checking | `resume-qa`, `ats-hound` | Builds the CV, runs the gates and the scorecard, sends a list of what to fix | CV-RULES 5 and 6 | Letters or Applying |
| 5 | Cover letters | `cover-letter-writer` | Only when a letter is wanted | CV-RULES 4 | Applying |
| 6 | Applying | **a named person of the team** (`apply-assistant` is off) | Decides, fills in the form truthfully, sends it | PLAYBOOK E to G, U | Tracking |
| 7 | Tracking | `tracker`, `gradharbour/run.py finish` | Sends every role, score and CV to GradHarbour with the exact file | PLAYBOOK R, CV-RULES 7 | Quality |
| 8 | Inbox | the website (`inbox-monitor` is off) | Reads the answers of employers in the customer's job mailbox | `docs/gradharbour.md` | Tracking |
| 9 | Quality | `quality-auditor` | After a run looks at the work of every department and says what went wrong. Repairs nothing | all of them | the founders |

The LinkedIn profile check is a service of its own: `python gradharbour/linkedin_profile.py --help`.

## The order of a run

Operations, Job search, Screening, CV writing and CV checking (at most 3 rounds, then a person), Cover letter when wanted, Tracking, **the team decides and applies in Operations**, Quality.

## Who may do what

- Only a named person of the team decides about a role and sends an application (PLAYBOOK G). The customer approves no role and no CV.
- Only CV writing changes the text of a CV. CV checking gives back a list and does not write.
- Quality reads everything and changes nothing. Its report goes to the founders and into the report of the run.
- Every department reports in one shape: the first line `DONE`, `WAITING:` or `FAILED:` with one sentence, then `ISSUES:` with one in each line.

## How this changes

A founder or Akash says "change X": a rule, a department, a step. The right page is changed on a branch (this one for departments and order, `PLAYBOOK.md` for applying, `CV-RULES.md` for CVs, the file of the agent for the steps of one department), with a pull request, and merged when the checks pass. An agent file that came from ApplyJet is changed through `gradharbour/upstream/changes.txt` only. Add a line here.

- 2026-12-23: First version, with the new Quality department.
- 2026-12-25: Moved here from `apply-desk/COMPANY.md`. Applying is done by a person and the inbox is read by the website, so those two agents are off. The numbers of the CV rules were wrong and are right now.
