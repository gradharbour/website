# Applying by itself: the plan and where it stands

For founders and any AI that builds on this. Decided by Akshay, 28 Dec 2026: **the AI does the whole job from the customer's details, signs in as the
customer, and asks the team only when a detail is missing.** This page says what is built, what comes next, and what has to be decided first. It changes
no rule by itself: the rules stand in [PLAYBOOK.md](../applyjet/gradharbour/rules/PLAYBOOK.md), and until a founder changes them there, a person still
signs in, enters codes and presses Submit.

## The idea

| Part | What it does |
| --- | --- |
| An AI (Claude today, GPT and Grok later) | Finds jobs, writes the CV and the answers. It gets text and gives text, and has no tools |
| GradHarbour | The only record: customers, facts, jobs, CVs, who has what, every result. Every AI and every screen reads the same rows |
| A cloud browser for each customer | Signs in as that customer, fills in the form, sends it, keeps the proof |
| The customer's inbox, connected by link | Brings codes and answers of employers |
| A teammate, on an iPad, phone or computer | Answers what is missing. The answer is saved for every later form |

## What stands in the way, and the answer

| The site asks | Answer |
| --- | --- |
| A question we have no answer to | Never guessed. The team is asked, or the customer with one press |
| A code by email | Read from the connected inbox and entered at once. No AI sees it, and it is not kept |
| A Workday account | One for each employer, with the customer's job email. The password is made and kept in the locked store |
| A picture test (CAPTCHA) | It is there to check for a person. No AI solves it and nothing goes round it: a teammate does it in the live page |
| LinkedIn, Indeed, Glassdoor | No software signs in there: LinkedIn does not allow it and can restrict the customer's account. The same job is looked for on the employer's own site, else it is on a short list for a person |

Never one shared browser for several customers: their accounts would mix. That is why Grok's own cloud browser is not used for signing in.

## The steps

| | Step | Done when | Now |
| --- | --- | --- | --- |
| 1 | Add a computer: each step is seen live, nothing is asked that the program can do by itself | Start gives three finished CVs for a practice customer and nobody helps | **Built.** Not tried on a real computer yet |
| 2 | The window of Start: who, who steps in, which computer, how many, what is missing. The work is given out at once | Every missing thing has a button that fixes it | **Built** |
| 3 | The whole form is filled in from the customer's details, emailed codes are entered, and a missing detail is asked for on the iPad | Ten practice forms are complete, and only truly missing details were asked for | Open |
| 4 | GPT, then Grok, then Grok's own computer in the cloud | All write CVs for the same five adverts and pass the same check | Open. A program with tools has to be locked first, as `Talk` in `pc.py` does for Claude |
| 5 | Signing in: a browser that stays signed in for each customer, Workday accounts, Outlook by link, the inbox every 5 minutes | One Workday application is complete from start to end and nobody helped | Open |
| 6 | Real applications: ten that a founder watches, then five a day, then more | | Open. Real sending is off (`GRADHARBOUR_SUBMISSIONS_ENABLED=false`) |

## To decide before step 5 and 6

Each needs a founder's written OK in the pull request, and a line in the change log of PLAYBOOK.md.

1. **Sending with no person looking.** The home page, about, FAQ, `llms.txt`, terms, privacy page and the customer's dashboard promise that a named member of our team checks each
   application before it is sent. Those words change first, and today's customers are told. Until then every application gets a look: one tap on the list of the day would do.
2. **Signing in, codes, accounts, consent boxes and Submit by software.** PLAYBOOK.md and RUN.md keep these for a person. The customer agrees in writing first.

## Where it stands in the code

| What | Where |
| --- | --- |
| The steps of adding a computer | `COMPUTER_STEPS` in `server/computers.mjs`, `tell` in `applyjet/gradharbour/pc.py`, `Tell` in `join/windows.ps1` and `join/mac.sh`, the words in `dist/staff-computers.js` |
| The window of Start | `dist/staff-start.js`; saved by `autopilotSave` in `server/applydesk-autopilot.mjs` |
| A customer kept for one computer | `applydesk_autopilot.computer`, `computerKept` in `server/computers.mjs` |
| The live line in a customer's window | `liveText` in `dist/staff-customer-overview.js`, `work` in `server/customer-board.mjs` |
| The cloud browser | [APPLYDESK-CLOUD.md](APPLYDESK-CLOUD.md) |
| The inbox by link | [JOB-MAILBOX.md](JOB-MAILBOX.md) |
