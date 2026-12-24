# GradHarbour's customers

ApplyJet does the job work for all customers of GradHarbour at the same time: it finds roles, writes the CVs and keeps track. GradHarbour stays the place where customers pay, say what they want and see their results, and where the team decides and applies. The two meet at one door, GradHarbour's agent link (`/api/agent/*`).

```
 GRADHARBOUR (the website)                              APPLYJET (your computer)

 customers, services, daily limits    --- roster --->   a client for each: folder and record
 wishes, answers, decisions, news     ---- pull ---->   their profile, answers and jobs
                                                        one worker for each client, side by side:
                                                        find, check, write, score
 Ready to decide: the team says yes   <---- push ----   roles, CVs (PDF, Word copy, ATS report), letters
 the team applies, results come in    <---- push ----   results that were noted here first
 "Last run" on the customer's page    <- run-report -   found, built, average score, problems
```

## Set it up in 5 steps

1. **The key.** An owner opens Operations > Team > Apply Desk agents at GradHarbour, makes the agent `applyjet`, and saves the key themselves in `%USERPROFILE%\.gradharbour\agents\applyjet.env`. It is shown once and works for 90 days. Never paste it into a chat.

   ```
   GRADHARBOUR_URL=https://gradharbour.com
   GRADHARBOUR_AGENT_KEY=gha_...
   ```

   Use an agent of its own, not the key of Apply Desk. Then GradHarbour shows who did what.
2. **A place outside every repo** for the customers' files (GradHarbour's rule). Then open a new terminal:

   ```
   setx GRADHARBOUR_AGENT applyjet
   setx APPLYJET_CLIENTS C:\ApplyJet\clients
   setx APPLYJET_DB C:\ApplyJet\applyjet.db
   ```

   Is there a `data/applyjet.db` already? Move it there first.
3. **Look, then save.** `python tools/gradharbour.py check` says what works. `roster` shows who would become a client, `roster --save` does it.
4. **Each new customer, once.** `pull nora-byrne` fetches what she told GradHarbour and writes a draft of her `profile/facts.md`. Go through it with her. Certifications and projects are optional (`projects_certs.md`). No CV goes out before that. `python tools/clients.py check nora-byrne` says what is missing, `resume nora-byrne` starts the work.
5. **One worker for each job.** Start Apply Desk must be on for her at GradHarbour (Operations > Customers > her page), because ApplyJet stops for everybody who is paused there. But switch off Apply Desk's own cloud run, which starts every 2 hours: it would do the same work a second time.

## Every day, for all of them

```bash
python tools/gradharbour.py roster --save        # who is new, who left, who is paused
python tools/gradharbour.py pull --all           # wishes, decisions, employer news
python tools/batch.py plan                       # who is due. Then start the workers: docs/clients.md, part 3
python tools/gradharbour.py push --all           # shows what would go, what waits, and why
python tools/gradharbour.py push --all --send    # sends it
python tools/gradharbour.py run-report nora-byrne --send       # after each run for a customer, also when nothing was found
```

- **Push two or three times a day, not after each job.** For each customer with new roles it counts as one of the runs the owner allows in a day (50 at first: Operations > Settings > AI spend caps).
- **Something broke or you pressed Ctrl+C?** Run the same command again. Every record has its own key, so nothing is there twice.
- **Nothing goes out** with a CV under 85 on ATS Hound or a failed check, with facts that nobody confirmed, with details of another person in it, for an employer the customer never wants, over their daily limit, or after their service has ended. The reason is printed, and the next push tries again.
- **"Apply Desk cloud run has stopped"** is a task GradHarbour gives its owner when no run was reported for 6 hours. At night that is normal. While the task is open there is no second one.

| `roster` says | What it means |
|---|---|
| `new` | a client now, paused until step 4 is done |
| `paused` | the team paused Apply Desk for them at GradHarbour, so they are paused here too. `back`: it is on again |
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

In their GradHarbour account: each role while the team looks at it, the CV that was used, its score and missing keywords, the stage of every application, news from employers, and closed jobs for 14 days. Not: how well a job fits, our notes, the parts of the ATS score, whether there was a letter, or why a role was left out.

## What stays out of GitHub

The key, the clients' folders, the database with its copies and exports, and real names in commits, issues and tests. The CV a customer gave GradHarbour is read for its facts and never saved here. After the service: `docs/clients.md`, part 5.

## Not tested: the live website

All of this ran on one computer with GradHarbour's real code and made-up people, never with gradharbour.com. So begin with one customer: `check`, `roster`, `pull` and `push` without `--send`, then with it, and compare with her page in Operations. The test:

```bash
export GRADHARBOUR_CODE=/path/to/a/copy/of/the/website     # there once: node server/build.mjs
python tests/test_gradharbour.py                           # without GRADHARBOUR_CODE: a small stand-in
```

## Another project instead of GradHarbour

Nothing of this is needed for that. `docs/database.md` has an example of each way in: the API (any language), the same tables in your own SQL database, a JSON file, and the list of changes that your program asks for in place of a webhook.
