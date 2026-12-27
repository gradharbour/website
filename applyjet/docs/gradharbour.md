# GradHarbour's customers

ApplyJet does the job work for all customers of GradHarbour at the same time: it finds roles, writes the CVs and keeps track. GradHarbour stays the place where customers pay, say what they want and see their results, and where the team decides and applies. The two meet at one door, GradHarbour's agent link (`/api/agent/*`).

```
 GRADHARBOUR (the website)                              APPLYJET (your computer)

 customers, services, daily limits    --- roster --->   a client for each: folder and record
 wishes, answers, decisions, news     ---- pull ---->   their profile, answers and jobs
                                                        one worker for each client, side by side:
                                                        find, check, write, score
 settings, orders, stops              <--- beat --->    the step and the role we are at
 Ready to decide: the team says yes   <---- push ----   roles, scores, CVs (PDF, Word copy, report), letters
 the team applies, results come in    <---- push ----   results that were noted here first
 "Last run" on the customer's page    <- run-report -   found, built, average score, problems
```

## Set it up

`../docs/APPLYJET.md` has every step: the computer, the key, the first customer, the hourly run, how to stop it and what it costs. Four things to know behind it:

1. **One key for each computer** (`applyjet-office`, `applyjet-cloud`), in `%USERPROFILE%\.gradharbour\agents\<name>.env`, saved by the owner and never pasted into a chat. A new run with the same key takes the place of the older one, so two computers must not share a key. And GradHarbour shows who did what.
2. **A place outside every repo** for the customers' files (`APPLYJET_CLIENTS`, `APPLYJET_DB`). Is there a `data/applyjet.db` already? Move it there first.
3. **Each new customer, once.** `start` (below) fetches what she told GradHarbour. It writes a draft of her facts from her form and her own CV, and sends the draft to the team. They read it, correct it and confirm it on her page in Operations. Only the confirmed text comes back, no CV goes out before that, and the work for her starts by itself. `python tools/clients.py check nora-byrne` says what is missing.
4. **One worker for each job.** The daily work must be on for her at GradHarbour (Operations > Customers > her page), because ApplyJet stops for everybody who is paused there. But switch off the older run's own cloud run, which starts every 2 hours: it would do the same work a second time.

**A teammate's own computer needs none of this:** `gradharbour/pc.py` does all of it, from one line in Operations > Team > Computers (`../docs/COMPUTERS.md`). It asks Claude without tools and calls `run.py` for the rest.

## Every hour, for all of them: one command

```bash
python gradharbour/run.py start                  # finds the jobs and prints the plan
python gradharbour/run.py next                   # one role to read: the advert, the facts, the questions
python gradharbour/run.py fit nora-byrne <role>  # takes the judgement, prints what to write
python gradharbour/run.py check nora-byrne <role> # builds the CV, runs every check, then the next role
python gradharbour/run.py finish --all           # sends everything, reports the runs and gives the customers back
```

An agent (Claude Code, Codex or a person) does that once an hour. `gradharbour/rules/RUN.md` is all it reads before it begins: 1 page. How to start it on a computer or in the cloud, and what it costs: `../docs/APPLYJET.md`.

- **`start` needs no model.** It reads GradHarbour's list, does what the team asked for first, sends what a lost network left behind, looks once for everybody at the open job boards and the lists that employers in Ireland publish on Workable, Personio and, when the team switched it on for somebody, Workday (`gradharbour/sources_ie.py`), and at the career pages that big employers run themselves (`tools/board_readers.py`: Amazon and Google, and 28 employers on Workday with the same switch), finds every other employer that has a job for the customers now, and puts the best jobs on each customer's list, the best fit of title, town and level first. No word about a customer goes into a question to a board. It does not ask LinkedIn, Indeed, IrishJobs or the feeds of `tools/find_jobs.py`: `gradharbour/rules/PLAYBOOK.md` says who looks there. The jobs of the page Jobs found come with GradHarbour's list: its own check compares them with each customer. With Suggest a person of the team adds one, with Add the best ones are on the list by themselves, and with Off there is nothing. From there a role goes on like every other one.
- **Every employer, not only those on a list.** `gradharbour/open_list.py` searches the way [career-ops](https://github.com/career-ops-hq/career-ops) (MIT) does: first who is hiring, then the employer's own board, then title and place, without a model. Who is hiring stands in the open job list of Stapply (public domain, CC0 1.0). Whole files are fetched, the same for everybody, twice a day at most. A job counts only when the employer's own board shows it. One search reads up to 150 boards in 3 minutes at most, and the next one goes on with the rest. When the list is not to be had, the search goes on without it.
- **Nothing to do?** Then it says so and why, and ends with exit code 3. No model is needed, and nobody is held at GradHarbour. So `watch` calls `start` first and the model only after exit code 0. Exit code 1 is a real problem, with the reason.
- **The team hears every step.** Each command of `tools/applyjet.py` tells GradHarbour how far the work is, at most once a minute for all customers together. The work goes on when that call fails.
- **One role is two commands and two short pages.** The facts and the rules are printed with the first role of a customer, not again with the next one. A check that fails prints only what is wrong. `next` prints the page again, whole. Roles like one that the team declined come last, with the reason.
- **`STOP` means stop.** When the team pauses a customer, ends the service or closes the run, the next command for them refuses. Do nothing more for them, run `finish`, go on with the next customer. Papers that were ready stay here and go when the team switches the work on again.
- **The team's settings count, not the numbers in the guides.** The lowest fit, the lowest ATS score, our own check of the CV, titles, length, order, the note for the writer: `pull` writes them into the customer's folder, the tools use them, and the plan names them. The team changes them in Operations.
- **An order from the team** ("write this CV again", "find jobs now", "a letter", "look at the adverts") is marked in the plan and comes first. A CV the team asked for is written whatever its score is.
- **A pasted link** that the team wants scored needs no run and no model: `start` reads the page, compares the customer's own CV with it and answers (`gradharbour/alone.py`). Only a public web page is read, never a file, an address inside a network, or a page behind a log-in, and nothing goes on a list.
- **Changed words of a CV** (the team pressed Edit) need no model either: `start` builds the CV with exactly these words and runs every check again. When one fails, the old version stays, and the team reads which line stands in no fact. Such an order waits while the customer has a run.
- **A page to prepare an interview** needs no model: `start` writes it from the words the advert asks for, the CV that was sent and the confirmed facts (`gradharbour/interview.py`). An example is a line the facts prove, never a new one. The team corrects the page and decides when the customer sees it.
- **`finish --failed "what went wrong"`** when it did not work. An agent that stops without a word is found by the first `start` that comes an hour after its last step.
- **On a computer that is thrown away** (a cloud run): `finish nora-byrne --cloud` deletes her folder and her data there, after GradHarbour has everything. When a paper still waits, it deletes nothing and says what to do.
- **On a computer that stays on:** `python gradharbour/run.py watch --run "<the command that starts your agent>"` runs `start` every hour and at once for an order of the team, and starts the agent only when there is work for a model. An agent that ends without `finish`, or that calls no command for an hour: what it made is sent, and its customers are given back. Without `--run` it only listens.

## The CV: what is checked, and what the team sees

`gates` stops a CV when a fact, a title, a date, a degree, a skill or a number is not in the confirmed facts, when the wording reads like a machine or like another customer's CV, when the pages, the summary, the skills or the bullets are not as the team set them, when the Word file does not read back whole, and when our scorecard is under the team's lowest score. The rules in words: `gradharbour/rules/CV-RULES.md`. The checks: `gradharbour/truth.py`.

```bash
python gradharbour/truth.py brief <job id> --client nora-byrne    # before writing: the words that count, the pages, the order
python tools/applyjet.py gates <md> <jd> <docx> --id <job id> --client nora-byrne
```

What the last `gates` found is in `data/checks/<job id>.json` of the customer's folder. It goes to GradHarbour with the CV: the score with its parts, the pages, the words found and missing, and every check with its note. The team sees it beside the CV. Three versions that fail: a person takes the CV.

## The LinkedIn profile check

A service of its own, in 12 parts with 100 points: `python gradharbour/linkedin_profile.py new --client nora-byrne`, then `score`, `start`, `draft`, `agree`, `report` and `deliver`. It writes only what the confirmed facts prove, compares titles and dates with the facts, and sends nothing without `--send`. Nobody signs in to LinkedIn: a person pastes the text of the profile, and the customer changes the profile.

## By hand

For one customer, or to look first:

```bash
python tools/gradharbour.py roster --save        # who is new, who left, who is paused
python tools/gradharbour.py pull --all           # settings, wishes, decisions, employer news
python tools/gradharbour.py push --all           # shows what would go, what waits, and why. --send sends it
```

- **Something broke or you pressed Ctrl+C?** Run the same command again. Every record has its own key, so nothing is there twice.
- **Nothing goes out** for a CV under the team's lowest ATS score or with a failed check, for facts that nobody confirmed, for a role that nobody has read, with details of another person in it, for an employer the customer never wants, over their daily limit, or after their service has ended. The reason is printed, and the next push tries again. What GradHarbour refused for good is not sent again until something about it changes.
- **"ApplyJet cloud run has stopped"** is a task GradHarbour gives its owner when no run was reported for 6 hours. At night that is normal. While the task is open there is no second one, and it closes itself when the tool is heard of again.

| `roster` says | What it means |
|---|---|
| `new` | a client now, paused until step 3 above is done |
| `paused` | the team paused ApplyJet for them at GradHarbour, so they are paused here too. `back`: it is on again |
| `left` | no live service for search or applications. Paused here, nothing is deleted |
| `DELETE NOW` | they asked GradHarbour to delete their data: delete them here the same day with the command it prints |
| `unsure` | the email or phone of this customer is on a record here, but it can't be told that it is the same person. Nobody is linked. Correct the wrong record and run it again |
| `you` | the owner's own account. It is never sent: your own job hunt stays as it is |

## Who decides, who presses Submit

These are GradHarbour's rules of today (`../docs/OPERATIONS.md` and `../docs/APPLYDESK-CLOUD.md`):

1. The team approves or declines every role in Operations > Apply queue > Ready to decide. The customer does not have to do anything, and can stop a role with "Not for me" until it is sent.
2. A named person of the team applies: by hand, or with Approve and submit in GradHarbour's cloud browser, which is off until an owner turns it on. On LinkedIn, Indeed and Glassdoor always by hand in the customer's own account, at most 5 a day.
3. GradHarbour records the application and reads the customer's job mailbox. `pull` brings both here.

ApplyJet never approves, submits, signs in or writes an email for these customers. A job that is with the team is marked here as `READY_TO_SUBMIT: with GradHarbour's team now`: no worker opens its form, and when two days' worth of them wait for the team, no more are made for this customer. Always apply from GradHarbour's list, because a "Not for me" shows only there. ApplyJet refuses to send for them, whatever the mode says, and refuses the mode `auto_submit`.

So every application still gets one look and one click of a person. Sending without that click is a decision for GradHarbour's owners, not a setting here.

## What customers see

In their GradHarbour account: each job and its steps, the CV and the cover letter that were sent, the interview page once the team shows it, news from employers, and closed jobs for 14 days. Never a score, a missing keyword, a note, how far a run is, or why a role was left out: those are for the team. The copy of their data that they can download has the confirmed facts, the ATS score of each CV with its missing keywords, and the notes of a role, so never write into a note how well a job fits.

## What stays out of GitHub

The key, the clients' folders, the database with its copies and exports, and real names in commits, issues and tests. The CV a customer gave GradHarbour is read for its facts and never saved here. After the service: `docs/clients.md`, part 5.

## Not tested: the live website

All of this ran on one computer with GradHarbour's real code and made-up people, never with gradharbour.com. So begin with one customer, and compare what `start`, `next` and `finish` say with her page in Operations. The test:

```bash
export GRADHARBOUR_CODE=/path/to/a/copy/of/the/website     # there once: node server/build.mjs
python tests/test_gradharbour.py                           # without GRADHARBOUR_CODE: a small stand-in
python tests/test_gradharbour_run.py                       # the hour. Without GRADHARBOUR_CODE it is skipped
python tests/test_gradharbour_day.py                       # the pages of a role, and the parts of a whole day
python tests/test_gradharbour_window.py                    # what the team asks for from the window of a CV
python tests/test_truth.py                                 # the checks of a CV
python tests/test_sources_ie.py                            # the lists of employers in Ireland
python tests/test_linkedin_profile.py                      # the profile check
python tests/test_carried_over.py                          # what the older toolkit proved, and the pages in gradharbour/rules/
```

## Another project instead of GradHarbour

Nothing of this is needed for that. `docs/database.md` has an example of each way in: the API (any language), the same tables in your own SQL database, a JSON file, and the list of changes that your program asks for in place of a webhook.
