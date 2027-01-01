# ApplyJet: start it, watch it, stop it

ApplyJet does the job work for our customers. Every hour it finds roles, reads the adverts, writes the CVs from confirmed facts only, checks
them, and puts them into Operations > Apply queue. A person of the team decides, and a person applies. The tool never sends an application.

It takes the place of the older toolkit, whose folder `apply-desk/` left this repository. **Never let both work at once:** switch off the old cloud run
(every 2 hours) before you begin with "Start it".

**Where this goes next** (the AI does the whole job and signs in as the customer; decided by Akshay, 28 Dec 2026, not in force yet): [AUTO-APPLY.md](AUTO-APPLY.md).

**The shortest way for a teammate's own computer is one line: [COMPUTERS.md](COMPUTERS.md).** What follows is the way by hand, for the owner.

## Start it

Best on a computer that stays on: there a model starts only when there is work for it. The cloud way below starts one every hour.

**1. The computer, once.** Install Python 3.10 or later, Git, LibreOffice and Claude Code (log in there with the team's account). Then:

```
git clone https://github.com/gradharbour/website C:\ApplyJet\website
cd C:\ApplyJet\website\applyjet
pip install -r requirements.txt
setx GRADHARBOUR_AGENT applyjet-office
setx APPLYJET_CLIENTS C:\ApplyJet\clients
setx APPLYJET_DB C:\ApplyJet\applyjet.db
```

Customers' files live in those two places, never in the repository. Open a new terminal after `setx`, and stay in the folder `applyjet`.

**2. The key.** An owner opens Operations > Team > Keys for ApplyJet and makes a key for the new agent `applyjet-office`. It is shown once and
works for 90 days. The owner saves it on that computer as `%USERPROFILE%\.gradharbour\agents\applyjet-office.env`, with two lines:

```
GRADHARBOUR_URL=https://gradharbour.com
GRADHARBOUR_AGENT_KEY=<the key>
```

One key for each computer. Two computers with the same key take the customers from each other. Then `python tools/gradharbour.py check`
says what works and what is missing.

**3. The first customer.** Begin with one. In Operations > Control press Start for them. Then `python gradharbour/run.py start` writes a draft of
their facts from the form and their CV. In Control open "Facts to check", read it against the CV, correct it and confirm it. No CV is
written before that, so whoever is responsible also has it as a task in My work. With **Confirm** the task is done and the next free computer
goes on at once. By hand, the next `start` finds jobs and prints a plan.

**The facts and the CVs that wait.** When somebody corrects the facts, CVs of before may still wait. Every confirmation compares them: a CV that names an
employer which the facts do not have, or other dates of one, gets a mark with one sentence (`facts_wrong`, `cvFactsMark` in `server/cv-papers.mjs`). It goes to
nobody then: Approve is refused, no form begins with it, and the Rooms and the Apply queue say the sentence, with "Write again" beside it. Facts that are put
right take the mark away. The words of a CV are also compared when they come, for a run may have begun with the facts of before. A CV whose words are
not kept (an older one, or one that a person uploaded) cannot be compared: when it is older than the facts it never goes by itself, and a person who read it may approve it.

**4. Every hour.** Save this as `C:\ApplyJet\agent.cmd`. The model may use these commands and write in the customers' folder, and nothing else. Keep
it so: an advert is the text of a stranger, and it can hold orders for a model.

```
claude -p "Read gradharbour/rules/RUN.md and do it. start has run already: begin with step 2." --add-dir C:\ApplyJet\clients --allowedTools ^
 "Bash(python gradharbour/run.py next:*)" "Bash(python gradharbour/run.py fit:*)" "Bash(python gradharbour/run.py check:*)" ^
 "Bash(python gradharbour/run.py finish:*)" "Bash(python tools/applyjet.py set:*)" "Edit(//c/ApplyJet/clients/**)"
```

Then start this and leave the window open. It looks once an hour, and within a minute when somebody presses "Run now" or asks for a new CV:

```
python gradharbour/run.py watch --run C:\ApplyJet\agent.cmd
```

After a restart of the computer, start it again (or let the Windows Task Scheduler do it at log-on). Bring in changes with `git pull`, and then run `pip install -r requirements.txt` again: a change can need one package more. Without it the rest works, and the search says what is missing.

**In the cloud instead:** a Claude Code routine every hour for this repository. Environment: `GRADHARBOUR_URL` and `GRADHARBOUR_AGENT_KEY`, with a key
of its own (`applyjet-cloud`). Set-up: `apt-get install -y libreoffice-writer` and `pip install -r applyjet/requirements.txt`. The network must reach
our website, the job boards, the employers' pages and `storage.stapply.ai` (the open list that says who is hiring). Prompt: "Work in the folder applyjet. Read gradharbour/rules/RUN.md and do it. End with
finish --all --cloud." That deletes the customers' files there when the website has everything.

## See that it works

- **Control, top line:** whether a computer is on, "last seen" and "next run"; its name and version show when the mouse rests there. Not seen for longer than an hour: look at the computer.
- **Control, one customer:** the state, and the step and role of now. In their window: the tab Runs (found, built, problems) and the tab CVs.
- **Filters in Control:** "Facts to check" waits for a person. "No sign from the tool" and "Last run failed" show the reason in the window.
- **On the computer:** `start` ends with "Not now: <customer>: <why>" for everybody who gets no work.
- The hours, CVs a day, lowest fit and lowest ATS score are settings in Control. A change counts from the next run.

## Stop it, and go back

- **One customer or all:** Pause in Control. The run stops at its next step, and nothing more goes out for them. Start: it goes on, nothing is lost.
- **The tool:** Ctrl+C in the window, or switch off the routine. For good, or when a key was seen by somebody: Revoke under Team > Keys for ApplyJet.
- **Something broke off** (power, network, a closed window): do nothing. The first `start` that comes an hour after the last step sends what is
  ready and gives the customers back. An agent that hangs is stopped after an hour.
- **A customer wants their data deleted:** `start` says `PROBLEM` with the command that deletes their files on this computer. Type it the same day.
  The website cannot do that for you.

## What it costs

Measured on 25 December 2026 with made-up customers and a local copy of the website. Tokens are worked out from the length of the texts.

| Run | Commands | Time of the tools | Calls to the website | The model reads / writes |
|---|---|---|---|---|
| Nothing to do | 1 | 2 seconds | 2 | No model starts |
| One new role | 5 | 40 seconds | 26 | about 3,500 / 800 tokens |
| Six roles, two customers: 3 CVs, 3 left out | 12 | 110 seconds | 60 | about 7,000 / 2,500 tokens |

A second role of the same customer is about 1,200 tokens to read, because facts and rules are not printed again. About every second CV needed one
correction: about 600 tokens more. Not measured: what Claude Code itself reads at each start, and the price. So look at the usage page of the Claude
account after the first day, and set "CVs a day" by that.

Not tried yet: the real website, a routine in the cloud, and step 4 with a real model (a stand-in did its part).

A later version of ApplyJet or Scrape Studio: [NEW-VERSIONS.md](NEW-VERSIONS.md). For who changes the tool or runs its tests:
`applyjet/gradharbour/upstream/README.md`.
