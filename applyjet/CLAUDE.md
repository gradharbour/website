# CLAUDE.md: read AGENTS.md, then this

`AGENTS.md` says how the work is done. This page says what is different in GradHarbour's copy. Where the two differ, this page wins.

- **What this is:** the tool that finds jobs and writes papers for customers of GradHarbour. Only the team and the tool read these files. Where they come from and how a new version comes in: `../docs/APPLYJET.md`.
- **Nothing here sends.** No application, no email, no message. No consent box is ticked, nobody signs in, no account is made. A named person of the team sends every application. The mode is always `prepare`.
- **Three roles are off:** `apply-assistant`, `inbox-monitor` and `outreach-drafter`. Nobody does their step.
- **There is one dashboard, the one of the website.** Where a guide says "the dashboard", "Customize" or "requests", nothing has to be done here: `python tools/gradharbour.py` brings the settings, the answers and the roles from the website and reports back (`docs/gradharbour.md`).
- **Customers' files never go into git and never stay in this folder.** They live outside the repository: `APPLYJET_CLIENTS` names the folder and `APPLYJET_DB` the database.
- **Do not change a file that came from ApplyJet by hand.** The list in `gradharbour/upstream/changes.txt` does it, so that the next version can be brought in the same way.
