# CLAUDE.md: what is different in GradHarbour's copy

**The hourly run for GradHarbour's customers: read `gradharbour/rules/RUN.md` and nothing else.** Its commands print the advert, the facts, the rules and the next step.

For every other work here `AGENTS.md` says how it is done, and this page says what is different. Where the two differ, this page wins.

- **What this is:** the tool that finds jobs and writes papers for customers of GradHarbour. Only the team and the tool read these files. How to start and stop it: `../docs/APPLYJET.md`. Where the files come from and how a new version comes in: `gradharbour/upstream/README.md`.
- **Nothing here sends.** No application, no email, no message. No consent box is ticked, nobody signs in, no account is made. A named person of the team sends every application. The mode is always `prepare`.
- **Three roles are off:** `apply-assistant`, `inbox-monitor` and `outreach-drafter`. Nobody does their step.
- **The work begins and ends with one command:** `python gradharbour/run.py start`, `next <client>`, `fit` and `check` for each role, and `finish <client>`. It claims the customer, keeps them and gives them back, so nobody uses `tools/batch.py` for that. When a command says STOP, do nothing more for this customer and run `finish`.
- **The rules for our customers are in `gradharbour/rules/`:** `RUN.md` (one run), `PLAYBOOK.md` (find and apply, A to Z), `CV-RULES.md` (CVs and letters) and `COMPANY.md` (who does what). They win over `docs/`, `prompts/` and the skills.
- **For our customers more is checked:** `gates` also stops a CV for a fact, a title, a skill or a wording that is not right, and for our own scorecard (`gradharbour/truth.py`). `python gradharbour/truth.py brief <id> --client <id>` says before the first line which words of the advert the facts prove. After three versions that fail, a person takes the CV.
- **The team's numbers win over the numbers in the guides:** the lowest fit, the lowest ATS score, the length and the titles of a CV. The plan of `start` names them, and `tools/applyjet.py` uses them.
- **There is one dashboard, the one of the website.** Where a guide says "the dashboard", "Customize" or "requests", nothing has to be done here: `python tools/gradharbour.py` brings the settings, the answers and the roles from the website and reports back (`docs/gradharbour.md`).
- **Customers' files never go into git and never stay in this folder.** They live outside the repository: `APPLYJET_CLIENTS` names the folder and `APPLYJET_DB` the database.
- **Do not change a file that came from ApplyJet by hand.** The list in `gradharbour/upstream/changes.txt` does it, so that the next version can be brought in the same way.
