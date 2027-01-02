# Applying by itself: the plan and where it stands

For founders and any AI that builds on this. Decided by Akshay, 28 Dec 2026: **the AI does the whole job from the customer's details, signs in as the
customer, and asks the team only when a detail is missing.** This page says what is built, what comes next, and what has to be decided first. It changes
no rule by itself: the rules stand in [PLAYBOOK.md](../applyjet/gradharbour/rules/PLAYBOOK.md), and until a founder changes them there, a person still
signs in, enters codes and presses Submit.

## The idea

| Part | What it does |
| --- | --- |
| An AI (Claude; for the questions of a form [any other](APPLYJET-WINDOW.md#any-ai) too) | Finds jobs, writes the CV and the answers. It gets text and gives text, and has no tools |
| GradHarbour | The only record: customers, facts, jobs, CVs, who has what, every result. Every AI and every screen reads the same rows |
| A cloud browser for each customer | Signs in as that customer, fills in the form, sends it, keeps the proof |
| The customer's inbox, connected by link | Brings codes and answers of employers |
| A teammate, on an iPad, phone or computer | Answers what is missing. The answer is saved for every later form |

## What stands in the way, and the answer

| The site asks | Answer |
| --- | --- |
| A question that the saved details do not say | The AI answers it from the customer's facts and names the line that proves it. No proof: never guessed, the team is asked, or the customer with one press |
| A PPS number, passport or bank details | Never asked and never kept. The box stays empty; a form that insists goes to a person |
| A code by email | Read from the connected inbox and entered at once. No AI sees it, and it is not kept |
| A Workday account | One for each employer, with the customer's job email. The password is made and kept in the locked store |
| A picture test (CAPTCHA) | It is there to check for a person. No AI solves it and nothing goes round it: a teammate does it in the live page |
| LinkedIn, Indeed, Glassdoor | No software signs in there: LinkedIn does not allow it and can restrict the customer's account. The same job is looked for on the employer's own site, else it is on a short list for a person |

Never one shared browser for several customers: their accounts would mix. That is why Grok's own cloud browser is not used for signing in.

## The steps

| | Step | Done when | Now |
| --- | --- | --- | --- |
| 1 | Add a computer: each step is seen live, nothing is asked that the program can do by itself | Start gives three finished CVs for a practice customer and nobody helps | **Built.** On 31 December 2026 one press gave two finished CVs for a real profile, from real adverts, with 93 and 90 on ATS Hound (a private copy of the site; the texts came from Claude through a stand-in for its command) |
| 2 | The window of Start: who, who steps in, which computer, how many, what is missing. The work is given out at once | Every missing thing has a button that fixes it | **Built** |
| 3 | The whole form is filled in from the customer's details, emailed codes are entered, and a missing detail is asked for on the iPad | The practice forms are complete, and only truly missing details were asked for | **Built.** Eleven made-up employers, two emailed codes, nothing sent (`node server/check-practice-forms.mjs`). The AI answers first (`node server/check-form-ai.mjs`). Tried with two open forms of real employers (Teamtailor, Workable), up to Submit: both complete, three questions for a person in all. Not tried yet: a real Greenhouse, Ashby, Lever or Workday form |
| 4 | GPT, then Grok, then Grok's own computer in the cloud | All write CVs for the same five adverts and pass the same check | Questions of a form: built (`minds.py`), for made-up customers until the makers stand on the privacy notice. CVs: open |
| 5 | Signing in: a browser that stays signed in for each customer, Workday accounts, Outlook by link, the inbox every 5 minutes | One Workday application is complete from start to end and nobody helped | Open |
| 6 | Real applications: ten that a founder watches, then five a day, then more | | Open. Real sending is off (`GRADHARBOUR_SUBMISSIONS_ENABLED=false`) |

## Many customers at once

What was measured on 31 December 2026, on one ordinary laptop:

| Work | Time | Side by side |
| --- | --- | --- |
| Judge one advert | 15 to 25 seconds | One customer at a time on each computer |
| One tailored CV, written and checked | 2 to 4 minutes; about 1 minute for each further version | the same |
| A customer's whole look: find, judge, up to three CVs | 13 to 16 minutes for two CVs | the same |
| One form of an employer | 2 to 30 seconds, plus the questions that only a person can answer | Three customers on each computer |

So one computer looks after about four customers in an hour, and about 50 in a working day (08:00 to 22:00). A second computer doubles that: nothing has to be set, it takes the next customer.

1. **One line for everybody.** Each running customer takes turns. Roles that wait and new finds take turns too. One customer's trouble never stops the next one.
2. **No computer is needed in particular.** Whichever is on takes the next customer, and the next form. When one is switched off in the middle, its work goes back into the line.
3. **Nothing under 85**, or under the lower score that an owner gave one customer. What the confirmed facts cannot reach is told to the team with the words that are missing, before a CV is written.
4. **People do two things:** approve, and read the form and press Submit. Everything between begins by itself.

What limits it: a computer has to be on, Claude's own limit on the log-in of that computer, and how much is confirmed in the facts of a customer. With thin facts hardly any advert can reach 85. So the skills that waiting adverts ask for stand as buttons under **Facts for the CV**: a person presses the ones that are true, and the work goes on at once.

## What step 3 does not do yet

- **The AI needs a computer that is on.** Without one a teammate gets the card at once, as before. When no computer takes the questions within 6 minutes, or one does not finish within 15, a teammate gets it too.
- **Emailed codes stay with a person** until an owner turns `cloudCodes` on. That is an engine switch: it needs a founder's written OK in the pull request, and the line about codes in PLAYBOOK.md changes with it.
- **Consent boxes** are ticked only after a named teammate tapped "Tick it for this form", for that one form, every time. Nothing ticks one by itself.
- Workday accounts and Outlook come with step 5.

## Who answers a question of a form

1. **The saved details** (`FORM_RULES`): no AI is needed.
2. **The AI**, on a computer of the team that is on. It gets the facts of this customer, the advert and the questions, and answers each one with the line of the facts that proves it.
   The program there (`form_answers.py`) checks each proof: a tool, a language and its level, years, a degree or a certificate has to stand in that line. An answer without a proof does not count.
3. **A teammate**, with a tap: only what is left. Always for a person: consent, health, convictions, relatives at the employer, and permission to work, pay, dates or working hours that the saved details do not say. So is an email address, a phone number and what somebody wants to receive ("updates about other jobs"). "Email marketing" or "phone support" is a skill, and the AI may answer it.

An answer of the AI is for that one form. Beside the form stand its words and the facts they come from, so the person who looks at the filled form can check them.

## To decide before step 5 and 6

Each needs a founder's written OK in the pull request, and a line in the change log of PLAYBOOK.md.

1. **Sending with no person looking.** The home page, about, FAQ, `llms.txt`, terms, privacy page and the customer's dashboard promise that a named member of our team checks each
   application before it is sent. Those words change first, and today's customers are told. Until then every application gets a look: one tap on the list of the day would do.
2. **Signing in, codes, accounts, consent boxes and Submit by software.** PLAYBOOK.md and RUN.md keep these for a person. The customer agrees in writing first.

## Where it stands in the code

| What | Where |
| --- | --- |
| The steps of adding a computer | `COMPUTER_STEPS` in `server/computers.mjs`, `tell` in `applyjet/gradharbour/pc.py`, `Tell` in `join/windows.ps1` and `tell` in `join/mac-linux.sh`, the words in `dist/staff-add-computer.js` |
| The window of Start | `dist/staff-start.js`; saved by `autopilotSave` in `server/applydesk-autopilot.mjs` |
| A customer kept for one computer | `applydesk_autopilot.computer`, `computerKept` in `server/computers.mjs` |
| The live line in a customer's window | `liveText` in `dist/staff-customer-overview.js`, `work` in `server/customer-board.mjs` |
| The cloud browser | [APPLYDESK-CLOUD.md](APPLYDESK-CLOUD.md) |
| What a saved answer says to a question of a form | `FORM_RULES` in `server/applydesk-forms.mjs`. A new kind of question: one line there and a case in `check-applydesk-forms.mjs` |
| What is asked, answered and used again | `server/form-questions.mjs`, table `form_questions`; the cards on the Apply queue and My work are `dist/staff-questions.js` |
| What the AI answers | `server/form-ai.mjs` (who gets what, for how long), `applyjet/gradharbour/form_answers.py` (the page for the AI and the check of its proofs), `form` in `pc.py` |
| Emailed codes | `applydeskCloudCode` in `server/applydesk-cloud.mjs`, `applydeskCodeFromMail` in `server/applydesk-autopilot.mjs`; the switch `cloudCodes` is off |
| The seventeen practice forms | [server/practice-forms/README.md](../server/practice-forms/README.md) |
| The inbox by link | [JOB-MAILBOX.md](JOB-MAILBOX.md) |
