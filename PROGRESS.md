# Development checkpoint · 14 December 2026

## Baseline

- Reviewed all 53 branch tips and reachable commit metadata (292 unique commits), the 16 issue records and 49 PRs available before this work. 42 PRs merged, #25 closed without merge. Open PRs were #5 (fit check), #13 (theme), #20 (CI), #61 (draft wording), #64 (Dossier evaluation) and #65 (approval policy). These counts describe the starting inventory.
- #60 directs development to `apply-desk-autopilot-design` at `9732e01`, 55 ahead and one behind `main` at `add5ba4`. The handoff records tasks 1–6, 13 and 17 as released via #46 through migration 0032. No live verification. Branch migrations include 0033 support inbox and 0034 cloud sessions.
- The handoff and the progress notes (taken out on 30 December, in the history) record tasks 14–16, 18–20 and 7 built on the branch. Task 8 at `93fddc2` awaits review. The previous paid runner is stopped. Do not restart it.
- #50 remains open. PR #61 targets the design branch and contains a documentation draft only. No submitted review was present. Keep both wording switches off. #65 remains a proposal.

## Changes for review

- #62 reproduced in Chrome. Blocked owners could not close eligible queue rows. Now show only Close for owners on the five states that allow it, preserve the reason, confirmation and server checks. No change to privileges.
- #66 reproduced against the stub. An approval with the global switch absent returned 200. Recheck both the global and cloud switches on final approval. Disabled cases return 409 without a provider submission.
- Windows Python lacked the Dublin timezone database. Added a Windows-only tzdata dependency. See [QA results](QA_TEST_PLAN.md).
- #63 still open. Server sessions and the mock tests do not provide the phone UI or provider integration. No production operations, customer import, external mail or employer submission.

## 15 December 2026: knowledge library, stage 1a gaps

- Branch `claude/knowledge-gaps-f65245`, with `main` merged up to `89fbfd1` (#93). No migration.
- Built: code facts and their hash, one service catalogue, shared copy rules, the stricter publish gate, support hours, templates merged with the library, `GET /api/agent/knowledge`, one home for the WhatsApp number, and the drift check with its allowlist.
- Needs a founder's written OK before merge: the agent route, the template merge and the new publish rules.
- Evidence: all 41 checks in `checks.yml` passed twice locally. The new Operations panels were not opened in a browser.
- Left for later: pages read from the library (stage 1b; every place is marked `1b` in `server/knowledge-drift-allow.json`), the assistant handing over on changed facts, and removing the Templates panel.

## 23 and 24 December 2026: Operations, the customer dashboard and Scrape Studio

- Live: `2396c5a` (#132), site version `ef7d02c1-2318-4a02-9739-40e6725ad2c8`, since 24 December, 22:06 UTC. Before it `dd9213b` (#131), version `d737ad3d-3aa5-468a-bf71-dde8a63a2652`, from 24 December, 09:30 UTC, and before that #124, #126 (migration 0047, live database exported first), #127, #128, #129 and #130 (`f39432c`, version `a1dd7838-626b-4f02-9855-ca5e00481eb5`). Migrations 0044 to 0046 stay reserved by #108, #109 and #111.
- Built: the faults of the backend audit, weekly and monthly reports in the dashboard and by email, jobs and hiring contacts from Scrape Studio ([contract](docs/SCRAPE-STUDIO.md)), the new customer dashboard, and Operations with one window for a customer.
- Decided by Deepak in writing: the team decides every role and CV, and nothing asks a customer for an approval or a log-in code. Customers see only what they need. ApplyJet takes the place of Apply Desk when its own development is finished.
- Evidence: all 71 listed checks passed on this computer and on GitHub, and 382 Python tests. Every changed screen was clicked through in a real browser with fictional customers. The team's own screens were not opened on the live site.
- #129 and #130 (what deleting removes) have Deepak's written OK of 24 December, also for two parts that were live already. Independent reviews before each release found that they could reach other people's data, so they were made stricter first: what may be somebody else's stays, and the owner reads what that is.
- Needs a founder's written OK: #125 (real submissions stay off, as they are live).
- The search boxes in Operations find names like Ömer, Łukasz and Иван, with or without their marks. The test bench now knows D1's limit of 100 levels in one expression.
- Left for later: the hourly copy to the Google Sheet reads a lot, and pressing Start for a customer with about 300 waiting roles takes 21 to 31 ms of processor time where the Free plan counts on 10.

Update this checkpoint with branch, commit, test evidence, open questions and PR after each handoff. Keep issue status on GitHub authoritative.

## 24 December 2026: ApplyJet and Scrape Studio as one system with Operations

- Order by Deepak in writing: bring ApplyJet and Scrape Studio in, one master dashboard for all customers, everything in step, CVs with their scores, timelines and links, dropdowns, Liquid Glass, faster automations, and work that can be given to teammates.
- Design: [the whole system](docs/superpowers/specs/2026-12-24-applyjet-studio-design.md) in nine parts and [team work](docs/superpowers/specs/2026-12-24-team-work-design.md) in three. Each part is a pull request and a release of its own.
- Part 1, repairs and look: an employer's invitation or offer counts as that step everywhere, the letter and the CV that were really sent show, the team's own labels are right, Liquid Glass on what floats, dropdowns with a search, and a new check runs by itself (`scripts/run-checks.sh` takes every `server/check-*.mjs`).
- Part 1 is live as `2396c5a` (#132), site version `ef7d02c1-2318-4a02-9739-40e6725ad2c8`, since 24 December, 22:06 UTC. It had no migration.
- Part 3, the link with ApplyJet, is built (branch `feat/engine-link`): one list of settings for everybody and for each customer, runs with their steps, orders from the team, why a role fits, the parts of a CV's score, facts the team confirms, and a pause that stops the tool at once. The team gets one reminder every 4 hours in place of an email for each role, and ready customers can start by themselves (off). Migration 0048 goes live before the Worker. It needs a founder's written OK for the pause rule and for the longer list of what a deletion removes.
- Next: part 3 (settings, runs, orders, facts and a pause that stops at once, migration 0048) and part 4 (the folder `applyjet/`). Migration 0049 is for team work, 0050 for found jobs.
- Team work, part B, is built (branch `feat/my-work`, on part A): My work is the first page in Operations, with giving, giving back, a due day and Undo; from one role to the next in the Apply queue; who has it and who is the lead on Messages, Tasks, Customers and in the customer window; Today is now Overview and says only what concerns the whole firm. Emails go to the person who has the work, and the morning email is on. Tested by `server/check-my-work.mjs` with two people and the role "bookings" in a real browser. No migration.
- Team work, part C, is built (branch `feat/team-view`, on part B): the Team view with moving by dragging and "Move to", Share out with a preview and Undo for 10 minutes, each person's days away and cover, Settings > Team work, the question "Give them to" before somebody leaves the team, and the lead in Control. Tested by `server/check-team-view.mjs` in a real browser. No migration, and no founder's OK needed.

## 27 December 2026: employers' own job boards and stronger writing rules

- Order by Deepak in writing: study the whole code of career-ops, take over how it searches and the new prompts for writing, in ApplyJet, in GradHarbour and in Scrape Studio.
- Branch `career-ops-search`. ApplyJet goes from `99ff64c` to `4a1d17f`: it reads open jobs with their full advert from the employers' own boards (Workday, Workable, Personio, Recruitee, Teamtailor, BambooHR, Breezy, HireHive, HiBob, Amazon, Google and TikTok beside Greenhouse, Ashby and Lever).
- The career pages of big employers are read as a rule. Workday stays off until somebody turns it on in Control, because applying there needs an account that a person makes.
- The writer's rules are new: how to read an advert, the CV and the wording. A text that the team published itself in Control still wins over them. The look "Recruiter" with the company first can be chosen like the other three.
- The list of employers comes from career-ops (CC BY 4.0) and is named in `applyjet/THIRD_PARTY.md`.
- Evidence: all 113 checks of `server/` and all test files of the folder `applyjet/`. No migration.

## 27 December 2026: the layout of a CV

- Live before it: `8ac5241` (#157), site version `fe836bbd-f32c-45c4-b749-78fb17a1d171`.
- Order by Deepak in writing: margins, borders, text size and font of a CV can be changed in the CV section, with all options, and the result is a perfect Word file, PDF or LaTeX file, and a page printed by Chromium.
- Branch `cv-layout`. The button "Layout" of a CV opens a window with all settings beside the real pages, four downloads and "Use for this CV" ([how it works](docs/OPERATIONS.md)). One file, `dist/staff-cv-draw.js`, sets the measures for the window, for Word, for the PDF and for LaTeX, so they look alike.
- Free fonts stand in for the ten fonts of Word in the window and in the PDF: `scripts/cv-fonts.py` makes them, and names their licences.
- Printed with Cloudflare's own browser before the release, with made-up words. Four faults were found and repaired: it has no Georgia and no Trebuchet; it starts only one browser in 20 seconds, so a second PDF waits its turn; on Linux a line with bold or grey words was a pixel higher than on Windows, so a full page could break at another line than in the window; and thin lines were rounded to 0.75 pt. Now the height of a line comes from its measures alone, and the PDF is printed three times as large and brought back to its size, so each thickness is exact.
- Evidence: `server/check-cv-layout.mjs` compares every page of the window with the printed PDF in 14 layouts, with all ten fonts, and reads the thickness of the lines out of the PDF, and uses the window on a computer and on a phone in a real Chrome. Test files were opened in Word and in LibreOffice and had the same pages as the PDF; with Garamond a full page can take one more in Word. No migration.

## 27 December 2026: only the space around the page, no border

- Live before it: `2f6fd74` (#158), site version `c41bb835-7115-4eaa-9d41-79bf5cdc23f1`.
- Deepak in writing: with "borders" he meant the space at the top, the bottom, the left and the right of the page, and not a line around it.
- Branch `cv-page-spaces`. The page border is gone from the window "Layout", Word, PDF, HTML and LaTeX. "Space around the page" stands first: four values, each for itself, or Narrow, Moderate and Normal as in Word. A layout that was kept with a border opens without it.
- A fault was found on the way: the window let a page be half a pixel too full, so with some margins a block stood on another page in the PDF. The window counts now as the printing browser does.
- Evidence: `server/check-cv-layout.mjs` changes each side alone and compares window and PDF with other margins in every font. 239 more layouts were compared, also pages that are full to a hair: no difference. A test file with four different margins has them in Word, PDF, HTML and LaTeX. With the alignment "Justified" Word can hold a word more in a line than the PDF; with "Left" the lines are the same. No migration.

## 27 December 2026: every employer that is hiring, not only those on our lists

- Live before it: `8847693` (#159), site version `885dc426-3b1d-4638-8ab9-05ae33436f65`.
- Order by Deepak in writing: make sure that the way career-ops searches for jobs is really part of ApplyJet inside GradHarbour, changed to fit it, for the best result.
- What was wrong: the hourly search read about 100 employers from fixed lists, most of them in tech. For made-up customers it found nothing for an accountant or a chef in Ireland and 1 job for a nurse.
- Branch `search-every-employer`. `applyjet/gradharbour/open_list.py` now goes the way of career-ops: first who is hiring, from the open job list of Stapply (public domain, about 800,000 jobs), then the employer's own board, then title and place, without a model. Nothing about a customer goes out, and only what the employer's own board shows counts.
- Changed to fit ApplyJet: titles that mean the same work, the level rule of the website, the best fit first and not the newest, jobs with animals kept away from care staff, Lever's boards in Europe, and jobs whose address has no number (they were dropped without a word).
- Two faults with places were repaired. A board that writes "Keswick, Cumbria" without a country looked as if it could be in Ireland: the list gives the country now. "Co. Meath, Ireland" was not understood as Ireland.
- Measured with real adverts on 27 December: 425 jobs from 141 boards in 61 seconds. Accountant in Dublin 0 before and 6 now, chef in Ireland 0 and 7, nurse in Ireland 1 and 7, data analyst in London 0 and 13, chef in London 0 and 29.
- Limits: the systems of most Irish hospitals and state bodies are not on the list, so nurses in Ireland still get few. Workday stays off as before. The computer that runs ApplyJet needs `git pull` and `pip install -r requirements.txt` once.
- Evidence: all test files of the folder `applyjet/` and all checks of `server/`. 33 real adverts of all eight systems were opened by the tools: all open, and all readable but one, which has no text at the employer. No migration.

## 27 December 2026: the public pages, polished blue

- Order by Akshay in writing: a new look for the whole site that keeps every function; the campus video stays the same, runs on phones too and starts fast; no example card on it; less text on the front page. This is the first part, the public pages. The customer dashboard and Operations follow, each in its own pull request.
- Branch `akshay/public-look-video`. The video fills the first card on every screen, with the words straight on it. The still behind it is now the video's own first frame, so nothing jumps when it starts. Phones get an upright cut of the same video (336 KB, the wide one is 745 KB). Reduced motion and data saver still download no video, and the pause button stays.
- Front page: one headline, one line and two buttons, then four steps, the dashboard, the services, the CV check and the questions. "What we never do" now opens and closes under the questions (`/#rules` still leads there).
- One rule for corners: an item in a rounded card has the card's radius minus the space between them, never under half of it (`--nest-r` and `--nest-gap` in `dist/apple.css`).
- Light and dark: the new colours open in a circle from the button, on every page with the button, also the dashboard and Operations. Instant with reduced motion.
- Footer: one row of links and one row of legal pages, about half as high. "How it works", "Fit check" and "Log in" are gone from it, because the top menu has them. WhatsApp is its logo, in one colour.
- Repaired on the way: the About page showed ticks beside "What we never do"; on phones the notes of the fit check stood before the questions; the booking page showed empty boxes when the times could not load, and now shows one message with "Try again".
- Evidence: see the pull request. `server/check-hero-video.mjs` now holds the new rules for phones. No migration, nothing in the worker or in the engine changed.

## 27 December 2026: the customer's dashboard, counted like Operations

- Live before it: `1e7d362` (#161), site version `f6f24245-2785-47c2-af8d-0dec06628e2d`.
- Order by Akshay in writing: the second part of the new look. The customer's Overview is laid out like the dashboard in Operations and uses the same numbers; the menu stays on top; a plain white or black background, and cards with an edge like the glass of iOS. No choice of colours.
- Branch `akshay/customer-dashboard`. `dist/board-parts.js` holds the ring and the counting rules that both sides now share. No new address, no migration, nothing in the engine changed; the worker changed only in its lists of services.
- Overview: four numbers, "This week" (ring toward the weekly goal, in preparation, awaiting reply, what was sent each day), "Next for you", the three latest updates in a card of their own, and "Your services", which is always open now. It fits one screen of a laptop. Jobs, Reports, Details and Support keep every function and have the same cards.
- Phones: the bar with the five tabs floats, and "Next for you" stands right under the numbers. Light or dark is also a button beside Refresh on wider screens.
- What only the team sees (runs, tasks, unclear emails, how a role was found) stays out of the customer's page.
- Every control was pressed with a real mouse in Chrome, on a computer and on a phone, with fictional customers, and what a person sees before and after was compared. Corrected: news about a service led to a card that was in sight already and nothing moved (the card now gets a line around it for a moment, also when the same link is pressed again); "Fill in from my CV" said nothing while it read and then only the word "pdf" for a file it cannot read; a preparation page that does not exist offered a download that does not exist either.
- Clearer in the same step: empty lists have a next step ("Show all so far", "Show all roles", "Show all reports"), a tick draws itself beside "Saved.", Remove stands apart from Replace and Download, Send stands where Save stands, and both links at the foot look the same.
- The six pictures of the example dashboard on Home and on the tour page show the new dashboard, with the same made-up customer and numbers that add up. The label "Example" and the numbered markers stand where they cover nothing.
- Four services on offer (Akshay, 27 Dec): Application Support, with a CV tailored to every job included, LinkedIn Profile Optimisation, LinkedIn Daily Posts and HR Email Outreach. The team does all of the work, after agreeing it with the customer. Open for a founder and the solicitor: the Terms (job accounts) and the Privacy Notice say a login is used to apply and follow up; updating a LinkedIn profile and publishing posts must be added there before that service is sold. Job Search Support, Interview preparation, CV Rewrite and the Career Launch Package are no longer advertised, suggested by the fit check or named in follow-up emails; `onSale` is false for them, and customers and leads who have them keep them. No public page offers interview help. The Interview Guarantee and the refund terms are unchanged.
- Services on the pages (Akshay, 27 Dec): Home has four short cards in a row, two by two on tablets, and one row that slides sideways on phones, also on /services. Both pages have the same icons.
- Operations follows the website (Akshay, 27 Dec: "do this always"; the rule is in AGENTS.md and `server/check-facts.mjs` holds both sides together). "Give a service" shows the four on offer, with the older ones behind a closed line; every service says what the team does; CV Rewrite and Mock interview show under the work only for a customer who bought them or where they were begun; automations and the library mark what is no longer offered, and the library has a list instead of a typed id. Open: the tool for emails to people who hire writes only to Ireland, and the page about HR Email Outreach does not say so.
- Evidence: `server/check-customer-board.mjs` holds the customer's numbers against the ones of Operations, `server/check-customer-look.mjs` is new and reads the contrast and holds the plain background, and `server/check-customer-dashboard.mjs` presses its way through the page. `server/check-ops-look.mjs` looks at the scrolling header in a low window now, because the Overview fits a window of 900 and has nothing to scroll there. GitHub could not start its own tests (billing), so all 115 checks ran on Node 24 on Akshay's computer. See the pull request for the rest.

## 28 December 2026: the look of Operations, the task menu, animals, and our own mailbox

- Branch `akshay/operations-look`. Asked for by Akshay. Migration `0066` (adds one column, `animal` on `staff_people`): export the live database before publishing.
- The look: glass cards, square icons, seven colours that change each day (Colour in the account menu turns it off), graphs, one title and one main button for each page, and the phone menus as tall as what is in them. Where to change it: [docs/LOOK.md](docs/LOOK.md). The website stays blue.
- One menu for each piece of work on My work, Board and Tasks: done, status, due day, give to a teammate, dismiss. Dismiss can be undone and counts for nobody.
- Teammates choose an animal as their picture (My picture in the account menu).
- The company mailbox is never a customer: no dashboard, not added, no service, counted nowhere. Its old account was not deleted.
- The home page shows the dashboard on the computer and on the phone on small screens too.

## 28 December 2026: one list of services, email the team, guides for every AI

- Asked for by Akshay, 28 Dec 2026. Branch `akshay/team-email`. No migration. Not live: shown first, and nothing was sent.
- **One list of services** in `server/services.mjs`. Before, the names stood in nine places (contact form, fit check, leads, automations, agents, workflow, dashboard, two in Operations). Now all of them read the list, and `check-facts.mjs` stops a second list.
- **Move to today's services**: a customer who was given services before 27 December still had the old ones. An owner moves them in one step; nothing gets shorter, the old ones stay on record under Ended, no email.
- **Connected**: `check-services-connected.mjs` compares every page a visitor or customer opens with the list, names what to change next, and follows one change from Operations to the customer's own dashboard. It found the refund page and its answer in the library: they named two older services and left out the two new ones. Now they say LinkedIn Profile Optimisation, LinkedIn Daily Posts, HR Email Outreach or any other service. What the guarantee covers is the same.
- **Email the team** (Team, owners only): an update with pictures from updates@gradharbour.com to people on the team only, a test to oneself first, at most 20 a day.
- Found on the way, live since #163: at log-in the animals of the team were read with a look-up for each row, which `check-command-centre.mjs` does not allow. Now it is one join.
- **Guides**: `docs/README.md` (which guide for which task, how the data is connected), `docs/STEPS.md` (steps for the business and the project), `GEMINI.md` and `.github/copilot-instructions.md`, a new `README.md`.
- To do after it is live: an owner moves the customers with old services, publishes the refund answer in the knowledge library, and sends the first update to the team.

## 28 December 2026: adding a computer step by step, and the window of Start

- Branch `akshay/auto-apply`. Asked for by Akshay. Migration `0067` (adds three columns). Live since 28 December 2026 (#166).
- **Decided by Akshay:** the AI does the whole job from the customer's details, signs in as the customer, and asks the team only when a detail is missing. This is the goal, not a rule yet: PLAYBOOK.md, the promises on the website and `GRADHARBOUR_SUBMISSIONS_ENABLED=false` are unchanged. Plan, order and what a founder has to decide first: [docs/AUTO-APPLY.md](docs/AUTO-APPLY.md).
- **Add a computer:** it installs what is missing by itself, and Operations shows each step, what it waits for and why it stopped.
- **Start applying** opens one window: who, who steps in, which computer, how many CVs a day, and what is missing with the button for it. The first work is given out at once, not at the next hour.
- **A computer can be chosen for a customer.** The others leave the customer to it while it is on. When it is off, the next free one goes on.
- Evidence: all 118 checks passed on this computer (three of them, `staff-control`, `staff-pages` and `team-view`, only when run again: they waited in vain for a page while the Python tests ran beside them), and the Python tests of `test_gradharbour*.py`. The new windows were looked at in a real browser at 1280, 820 and 390 px, light and dark.
- Not tried: a real computer, a real log-in to Claude, a Mac. GPT and Grok are not built. GitHub runs no checks at the moment (billing).

## 28 December 2026: forms are filled in, codes are typed, and only what is missing is asked

- Branch `akshay/fill-forms`, step 3 of [docs/AUTO-APPLY.md](docs/AUTO-APPLY.md). Asked for by Akshay. Migration `0068` (adds one table and one column). Live since 28 December 2026 (#167).
- **The whole form** is filled in from the customer's saved details. What they do not say is never guessed.
- **What is missing is asked once**, as a card on the Apply queue and on My work: tap the answers, and the forms go on by themselves. An answer is used for later forms too. It stands in the customer's window (Details > Answers for forms), to change or remove.
- **Emailed codes** can be typed by the cloud browser (`cloudCodes`). Off: a founder's written OK in the pull request turns it on, and PLAYBOOK.md changes with it.
- **Consent boxes** are ticked only after a named teammate tapped it, for that one form.
- **Ten practice forms** (`server/practice-forms/`, `check-practice-forms.mjs`): 15 missing details asked, two emailed codes typed, nothing sent.
- Unchanged: PLAYBOOK.md, the promises on the website, `cloudLive` off and `GRADHARBOUR_SUBMISSIONS_ENABLED=false`.
- Not tried: a real employer's form, Cloudflare's own browser, a real mailbox. Not built: free text written by an AI, Workday accounts, Outlook, GPT and Grok, questions sent by the program on a computer.
- Evidence: 116 of the 120 checks passed in one full run on this computer. The other four passed when run again: `help` (a help text was too long) and `knowledge-drift` (the notice period "90 days" had to be explained) after a fix, `customer-window` and `staff-menu` with nothing changed (in the full run `staff-menu` reported that the computer's network had changed, and `customer-window` waited in vain for a page at that time). Two checks are new: `check-practice-forms.mjs` and `check-form-questions.mjs`. The pages were looked at in a real browser at 820 px and, dark, at 390 px. The Python tests were not run: nothing in `applyjet/` changed. One of the ten practice forms needed no question; the gaps in the others are there on purpose, so this says nothing about real forms.

## 28 December 2026: the AI answers forms first, no PPS number, and an email for a computer that is gone

- Branch `akshay/ai-answers`. Asked for by Akshay: most decisions by the AI, so that teammates are asked less; no PPS question and no box for it; the steps to connect a computer by email, the first time and when the connection is lost. No migration. Live since 28 December 2026 (#168, `bc45357`, site version `ae3627b6-dd69-4b1d-9f3b-8e1caec9e68d`).
- **The AI answers first** (`server/form-ai.mjs`, `applyjet/gradharbour/form_answers.py`): a computer of the team that is on answers what the saved details do not say, also "Why do you want to work here?". Each answer names the line of the facts that proves it, and the program refuses it when that line does not say so. A teammate is asked only for the rest, or when no computer is on or answers within minutes.
- **Always for a person:** consent, permission to work, health, convictions, relatives, pay and dates that the saved details do not say. The answers of the AI are for that one form, and the person who checks the filled form sees them with their proof.
- **PPS, passport, bank details:** never asked, never kept. An optional box stays empty, and a form that insists goes to a person.
- **The email about a computer** (`computerMails` in `server/computers.mjs`): when somebody becomes an admin, by the button **Email the steps**, once when a computer gave no sign for a working day, and once when it needs its person. It holds no line and no key.
- PLAYBOOK.md F3 changed, with a line in its change log. Unchanged: `cloudLive` and `cloudCodes` off, `GRADHARBOUR_SUBMISSIONS_ENABLED=false`, and the promises on the website.
- Tests: all 121 checks pass on the final code: 120 in one full run, and `check-charts.mjs` three times out of three afterwards. In the full run its small card with the numbers of a week was not there once. This change does not touch that page or that check, and why it happened is not proven. The program of the computers: 9 whole runs against the website's real code and 230 other tests pass. New: `server/check-form-ai.mjs`, `applyjet/tests/test_form_answers.py`.
- Not tried: a real answer of Claude, a real computer of the team, a real employer's form, a real email.

## 28 December 2026: the whole way of an application, tested as one

- Branch `akshay/apply-path-test`, asked for by Akshay: "test the main part starting for apply job everything is connected and data is stored correctly". No migration. Live since 28 December 2026 (#169, together with #170).
- New: `scripts/apply-path.mjs`. Two made-up customers, one computer of the team and an employer on this computer, from Start applying to an interview, with the real website code, the real program and a real Chrome. 63 looks into the pages, the database and the files. Claude, the job search, Google and the employer are played.
- Found and put right: after the facts of a new customer were confirmed, no computer went on before its next hour (now the first confirmation of a draft asks the next free one); nobody was told that the facts wait (now one task for whoever is responsible); the draft did not say which CV it came from (now it does, so a newer CV shows); a question about email marketing as a skill went to a person (now the AI may answer it, and what somebody wants to receive is always for a person).
- The first form of the "go on" order was too wide: it also came when no computer had waited, and four of the program's tests showed it. `server/check-engine-link.mjs` covers both cases now. Two tests of the computer's program had an old stand-in and failed on `main` too; put right.
- Evidence: all 121 website checks pass in one full run on the final code (28 December 2026, this computer). The walk: 63 looks, all right. The program: 114 of 114 tests that run against the website’s real code.
- Not run here: `applyjet/tests/test_open_list.py` needs the package zstandard, which this computer does not have. The files it tests are unchanged.
- Not tried: a real computer of the team on the live site, a real answer of Claude, a real employer's form.

## 28 December 2026: the customer's Gmail connects by a link that goes out by itself, and every job email in one inbox

- Branch `akshay/gmail-inbox`, on top of `akshay/apply-path-test` (#169). Asked for by Akshay: a connect link to the customer's email, and every email to be read in GradHarbour. Gmail only. No migration. Live since 28 December 2026 (#170, `81975e3`, site version `68fe898d-f8c4-41f0-81a5-287d98c5d285`).
- **The link goes out by itself** (`server/connect-self.mjs`): once when applying runs for a customer who never connected a mailbox, one reminder with a new link after 3 days, and 3 days later one task for whoever has the customer. An owner turns it off in Control: "Ask for the Gmail by itself". A pause no longer ends the link, because employers go on writing.
- **After publishing:** every customer for whom applying runs and who has no connected Gmail gets this email once, without anybody pressing a button. On the day of the release applying ran for nobody, so nobody got it.
- **The job inbox** (Operations, Messages): every email about an application of all customers, with the open email beside the list, five kinds, a search, and the way there from a customer and from a job. The whole email comes out of the customer's Gmail when somebody opens it. Nothing of it is stored, codes are hidden, links can be pressed only when the sender is proven, and the activity log says who opened it.
- **Read more often:** every second run of the 5-minute check reads the mailbox that waited longest: one connected Gmail every 10 minutes, from six on each once an hour as before. Refresh reads the two that waited longest at once. The job and Refresh never read the same mailbox at the same moment.
- Seen on the live site after the release and put right on the branch `akshay/control-mailbox-word`: the list in Control still said "Not switched on yet" where the customer's window says "Not connected".
- New check: `server/check-job-inbox-page.mjs` (a real Chrome at 1280 and 390). `check-connect-link.mjs` and `check-employer-mail.mjs` have new parts.
- Evidence: All 122 website checks pass in one full run on the final code (28 December 2026, this computer). The job inbox was looked at in a real Chrome at 1280 and 390, with made-up people and a played Gmail. A first full run had three failures, put right before it: a placeholder in the search box, an older check that did not know the connect email, and a time in the new part of `check-employer-mail.mjs` that failed in some minutes of the hour (now tried at ten times of the day).
- Not tried: a real Gmail of a customer, a real email of an employer, Google's own page for the permission. Until Google has reviewed our app, at most 100 people can connect, and the app has to stand on "In production" at Google, or each connection ends after 7 days.

## 28 December 2026, evening: the first computer, and what the Overview says

- Asked by Akshay: "remove we never ask you for password" (#172), plain confirmations without a person, a button to show a box large, a list of applications that scrolls, a link to the mailbox, and "not working, find a solution" after the first computer was added.
- **Why nothing happened on the first computer.** It took the order, read the CV and wrote the draft of the facts. Then it waited for a person, and no page said so. The button Confirm was grey as well: the tool marks every heading of its draft with "(to be confirmed)", and somebody had to delete all marks by hand. Every new customer would have stopped there.
- Now: the Overview says "Confirm its facts once" with a button that leads there, one press confirms, and the next free computer goes on at once. An order that ended without any work says why. The count of waiting orders leaves out paused customers.
- Real gaps still stop the button: a line that says "to be confirmed", a job without a title and dates, a CV without text. A named person confirms the facts, as before (CV-RULES.md).
- A confirmation that also explains the hiring in general counts as received (`mailSecondLook`). ApplyJet's own rules and the comparison with them are unchanged.
- Asked by Akshay as a rule for all later work: phone and tablet are also checked on their side (AGENTS.md). First finds: links, folds and the dropdown of the lead were too small for a finger there, and the head of the customer's window took too much of a low screen. Both are put right.
- Tried with the real program and a made-up customer against this website: draft, one press on Confirm, and the next look makes the customer active with nothing missing. A CV whose jobs have no readable title and dates still stops, as it should.
- No migration, no new setting, and the program on the computers is the same.

## 28 December 2026: the ApplyJet window, first version

- Asked for by Akshay: an app on the computer where the logins of many customers are saved, many LinkedIn and many Indeed accounts too, where one sees and changes what happens while a form is filled in. Guide: [APPLYJET-WINDOW.md](docs/APPLYJET-WINDOW.md). Branch `akshay/applyjet-app`, no migration.
- Built: `gradharbour open`, a real Chrome for each customer that stays signed in, forms filled in live with stop and go on, questions to the AI first and then to a person, ten made-up employers to practise with, new versions by themselves. The form filler is the website's own, now shared with the program (`formEngine` in `server/pack-computers.mjs`).
- Found and corrected on the way, in the cloud browser too: a required question with the buttons Yes and No never counted as answered when the answer was No, and a box that is switched off counted as empty.
- Decided: LinkedIn, Indeed and Glassdoor stay by hand, in a browser that no program is connected to. Submit is always a person's. No open port.
- Needs a founder's eye before the release: one new sentence in the privacy notice and one in the terms (a customer's accounts can stay signed in on a computer of the team).
- Not tried: a Mac. Next: any AI and a local one, an alert on the phone with the live tab, then real applications in the window (a founder's written OK).

## 28 December 2026: the window linked to Operations, any AI, alerts and the live view

- Asked for by Akshay: any AI, also a local one; an alert on the phone when an application is stuck; the browser seen and used from a phone for a human check; everything connected to GradHarbour's server and tested. Guide: [APPLYJET-WINDOW.md](docs/APPLYJET-WINDOW.md). Branch `akshay/applyjet-any-ai`, on top of the window. Migration `0069` (three new tables, add-only).
- Built: "On the computers" in the Apply queue, answers both ways, alerts by Web Push without words in them, a live view from browser to browser, GPT, Grok, Gemini and a model on the computer beside Claude, each after a test. An eleventh practice employer has a human check.
- Decided: Operations on the phone's Home Screen is the app, with email beside it, in place of an app of our own, WhatsApp or Telegram. A ready-made tool shows a whole computer. Passwords are never typed on the phone. LinkedIn, Indeed and Glassdoor are never shown and never filled in.
- Off until a founder's written OK: `windowLive`, forms of real customers in the window. GPT, Grok and Gemini work with made-up customers only until their makers stand on the privacy notice.
- Found and corrected on the way: a live view that stayed on "Ready to submit" after Submit; a person at the computer who saw only in one place that somebody looks; an answer from Operations that the window called its own; a window that went on with real forms after the switch went off; a computer that fell asleep while a form waited for somebody with a phone; a customer whose browser was deleted only in part when Chrome still held a file. Tried once with visible windows on Windows 11, one of them minimised.
- Not tried: a real iPhone, iPad or Mac; a real key of OpenAI, xAI or Google and a real local model (all had stand-ins); two devices in different networks.

## 29 December 2026: the fit check stops jumping while it loads

- Branch `akshay/fit-check-jump`. Asked for by Akshay. No migration. Not live yet.
- Before: until the script had come, the card of `/fit-check` was 42 px high, then it opened to about 918 px and pushed the note and the footer down. Now the seven answers of the first question stand in the page itself (`dist/fit-check.html`) and the card keeps their room from the first paint (`dist/apple.css`). Words and look are unchanged.
- Without JavaScript the card stays small and says what to do, and no empty room is left when the reading takes the place of the questions.
- The answers stood in `dist/fit-check.js` before. `server/check-funnel.mjs` now compares the ones in the page with the list the server accepts.
- New part 7 of `server/check-public-look.mjs`: the scripts come 1.2 seconds late, on 390, 768, 844x390, 1024x768 and 1280, light and dark, and nothing may move. It fails on the old page and passes on the new one.
- Evidence: all 122 website checks pass in one full run on this code (29 December 2026, this computer). Looked at before and after at the five sizes, while loading and when ready.
- Not tried: a real phone on a slow connection.

## 29 December 2026: CV template, prompts and inspiration CVs, and the program installed on a real laptop

- Asked for by Akshay: change the CV template and the prompts, add a CV that one likes as inspiration, make ApplyJet's template the best it can be, and test installing on this laptop. Branch `akshay/applyjet-resume`, on top of `akshay/applyjet-any-ai`. Migration `0070` (two new tables, add-only): export the live database first.
- **Template:** a fifth look, **GradHarbour**, is the standard for every new CV of a customer without a template of their own: job title first with its dates, then the employer and the place, dark blue headings, one column. The tool, the window Layout and the PDF draw it from the same measures. CVs that are there stay as they are.
- **Prompts:** Control > CV and prompts has a fifth text, "Answers in forms", with drafts, versions and a founder who publishes. What no text can change stands under each, now also for forms.
- **Inspiration CV:** a Word file or a PDF is read in the browser and never sent. Its look and how it is written are taken, never its words or whose it is.
- **In the ApplyJet window:** the card "CV and prompts" shows all of it and opens the right page of Operations.
- **Installing:** `scripts/try-install.mjs` passed on Windows 11 from the line in Operations to removing it ([COMPUTERS.md](docs/COMPUTERS.md#tried-on-a-real-computer)).
- Found and corrected on the way: Cancel in the file picker closed the whole template; the window Layout could end a page earlier than the PDF; the window stayed open while the program was removed; removing ended with an error line; three test files and the made-up phone numbers of the window were on no list of the updater, so the next ApplyJet would have been stopped there.
- The new look was opened in Microsoft Word 16 on this computer, once as ApplyJet makes it and once as the window Layout does: one page each, the same lines and the right fonts.
- Not tried: inspiration CVs of real people made with Canva or LaTeX, a Mac.

## 29 December 2026: every check passes on Linux too

- Asked for by Akshay: finish what is open. Branch `akshay/checks-on-linux`. No migration, no new setting. Not live yet.
- Why: GitHub has started no check since 27 December (the billing of the account), so all checks were run on a Linux computer with Chrome, as GitHub does. Five of 125 failed. One of them was only a slow computer.
- **ApplyJet window on Linux** (`applyjet/gradharbour/desk.py`): Chrome did not start when the program had ten or more files open, because `/bin/sh` of Debian and Ubuntu takes only numbers of one digit there. And an answer that ends the connection now says so, so the next question is not lost. Windows was not affected by the first.
- **Operations** (`dist/staff-look.css`): with a wide letter "Active customers" ran out of its tile between 961 and 1500 px, so the picture now stands beside the number there, as on a phone. On a narrow phone (up to 480 px) "Start outreach" covered the "?" beside "Hiring contacts" and now has its own row.
- **The check of the live view** waited 10 seconds for a picture that can take 10.4. It now waits 30 (`server/check-window-live.mjs`). The live view itself is unchanged.

## 29 December 2026: real forms in the ApplyJet window, for one customer at a time

- Founder's OK, Akshay, 29 December 2026, in writing: real forms in the ApplyJet window **for Akshay's own profile only**, and Akshay presses Submit on every form. Branch `akshay/window-one-customer`. No migration and no new setting in the host. The program on the computers gets a new version by itself.
- Before: the switch `windowLive` counted for every customer at once, so it could not be switched on under this OK. Now there is a list of customers, `windowFor`, empty by itself. An owner puts one customer on it in Control > the customer > Settings. A `windowLive` that was saved before counts for nobody.
- Everybody who is not on the list is refused in every way in: the list of roles, opening one, the CV and the letter, what a computer says about a form, answers and a live view. Switched off again, only the forms of this customer stop. A customer who is deleted leaves the list.
- Akshay also asked for a rigorous test with real customers' data. `server/check-window-real.mjs` takes three made-up customers with messy, real-looking details from their own log-in to Submit, with the packed program, a Chrome each and employers that write down what they get. It found, all fixed with a test that failed first:
  - "Start all" stopped every form but one: the server refused a role that nobody had taken yet as "Somebody else has this role now."
  - A CV that was missing on the server: the form went on, and the employer would have got an error text as the CV. Now it stops and says so. A CV of more than 700 KB was left out without a word: now up to 2.8 MB goes in.
  - An Irish number without +353 led to three needless questions. Numbers with 00353 or (0) went into forms as typed.
  - "María José García-Márquez" got "José García-Márquez" as the last name by a guess. Names of three or more words are asked once now.
  - An answer given at the computer was forgotten when the window closed and stayed open in Operations. It is saved now. A question answered on one form while the next was on its way came twice.
  - "Preferred ..." was read as "referred": such an answer was asked again on every form.
  - A form of somebody who was switched off still offered "I press Submit".
  - An empty window said only "No forms here yet", and Akshay asked where the button to start is. It now shows what comes first, with a button to each place in Operations.
  - 22 buttons in the settings of a customer were too small on a phone held sideways.
- Not switched on by this change. After the release an owner switches it on, and the facts of the profile have to be confirmed before a CV is made and a role can show in the window.

## 29 December 2026: the first steps of ApplyJet lead to the right button

- Akshay tried the steps after the release and said it does not feel as if it works. Looked at on the live site, without pressing anything that saves. Branch `akshay/applyjet-first-steps`. No migration, no new setting.
- What was wrong, all fixed with a test that failed first:
  - The window named the steps in the wrong order: roles approved, then CVs. In fact nothing can be approved without its CV, and no CV is written before the facts are confirmed. 17 of Akshay's 18 roles had no Approve button for that reason, and nothing said why.
  - "Open" beside the roles led to the Pipeline of the customer, where nothing can be approved. It now opens the Apply queue with only their roles. "Open" beside the facts led to a closed part; now it is open and **Confirm** is on the screen.
  - The Apply queue began with 61 roles of a paused customer that nobody can press anything on. They stand last now, and what can be approved stands first.
  - An admin saw "Real forms in the ApplyJet window: off" and no button. Now it says that only an owner can switch them on.
  - Nobody was told that 11 of the 18 roles are on LinkedIn, which the window never fills in. The window says it now, also for a role whose row does not name the job site.
- `server/check-window-real.mjs` now presses each of these buttons and looks whether the next button is really on the screen: a laptop, a phone and a tablet held sideways, as an admin and as an owner, with facts as long as a real person's.
- A press with the mouse could get lost: the window draws itself again with every bit of news, and a button that was replaced between press and release did nothing. It happened most while forms were being filled in. Now nothing is drawn while a button is held down (`draw` in `window.js`). Seen first as a test that failed only when the computer was busy.
- Not done for Akshay: confirming the facts, approving and the switch stay a person's press.

## 30 December 2026: a full test of the live site and what it found

- Asked for by Deepak: test the front end, the back end and the automations. Branch `deepak/qa-30-dec`. No migration, no new setting.
- Looked at on the live site, without changing anything there: every public page and link, every page and tab of Operations, the customer window, the customer dashboard, about 130 addresses with and without a log-in, and the log of the scheduled runs. No server error.
- Repaired, each with a test that failed first:
  - Overview said "The older engine needs attention" although that engine is switched off. It now raises an alarm only when it is switched on. Emails that were closed as "Not sent" no longer count as waiting, there and in the weekly report card.
  - A customer whose job mailbox stopped got a "Reconnect" email every day without an end. Now it goes at once, after 3 days and after 10 days. The task of the team stays.
  - Boxes such as "I accept ...", "I understand that my data ..." or "I authorise ..." did not count as consent, so an answer to one form was used again on the next. Now a person answers them on every form.
  - With a wide letter the buttons on Customers covered the help on a phone, and the buttons of the customer window took two lines on a tablet. On Overview the tile "Active customers" stood out of its column on a phone.
  - The small card of a graph vanished when a phone's address bar came or went. It stays now.
  - Paging the calendar of the tasks back to the week of today and then choosing a month showed the month of that week's Monday: on 1 January 2027 it said December 2026.
- Checks that failed on GitHub for a reason of their own: a date that names its year around New Year (also a fixed 8 December, which would fail from 1 January), the new day at midnight, and ApplyJet's `test_facts`, which still expected the marks that the page takes out of a draft. `check-job-fits` failed only between 00:47 and 00:51, because its made-up clock came into the next day. The two window checks need the packages of `applyjet/requirements.txt`, which GitHub's website job installs now. The Linux repairs of Akshay (`akshay/checks-on-linux`) are in this branch; the new look of the home page in that branch is not.

## 29 December 2026: a CV with the job title above the company

- Akshay confirmed the facts of their profile, and the next run wrote no CV. Branch `akshay/facts-with-the-title-above`. No migration, no new setting.
- Why: many CVs have the title on one line and "Company | City | dates" under it. The draft of the facts kept these as two lines, and the checks read the company as the title and the city as the employer. So every CV was refused: "Employer ... is not in facts.md". Now each such pair is one line, "### Title | Company, City | dates", in the copy that the writer and the checks read (`titles_first` in `applyjet/gradharbour/own_words.py`). The confirmed text at GradHarbour stays as it is, so nobody has to confirm anything again.
- Only a line that names a job, in capitals as a title is, becomes the title. "Worked with the QA Lead" does not.
- Left as it is: a role whose page has no sign that the job is still open goes to a person, also when its text can be read.
- Akshay is an owner of Operations too since 29 December 2026, as they asked in writing: their address stands in `GRADHARBOUR_OWNER_EMAIL` after the two that were there.
- `check-desk-screens` failed from 30 December on, also without this change: a call in two days is then in the next year, and the page rightly writes the year. The check allows it now.

## 30 December 2026: clean-up

- Order by Deepak in writing: clean up the junk in the whole website and backend.
- Taken out: 168 old pictures and test notes in `docs/design` and `docs/qa` (41 MB), finished plans and progress notes, `ROADMAP.md`, three test scripts that no longer passed and that nothing ran, eight pictures of the site that no page shows, 726 style selectors without an element, and three values in the code that nothing read.
- Everything stays in the history of the repository. No live data was deleted, no page, address or table changed.
- Evidence: every page of the site, the customer dashboard and Operations was drawn with the old and with the new style sheets, light and dark, on a phone and on a computer, and each element was compared: no difference.

## 30 December 2026: Inbox replies

- Order by Deepak in writing: "add inbox replies to customer as well" and "at backend change name to inbox replies".
- The customer's Overview has a card Inbox replies: what employers wrote about an application, the newest first, each with a sign (tick, cross, page or envelope), the company, the kind and the subject of the email. Four lines show, "Show all" opens the rest, and a line opens its role. Automatic receipts are left out, as in the number "Employer replies". Latest no longer says the same things a second time.
- In Operations the panel "Employers' replies" is called "Inbox replies", in the customer's window and for all customers.
- The customer's page had these messages already in the history of each role, so the server sends nothing new. No migration.

## 30 December 2026: job search, the database, accounts, marketing emails and calm pages

- Orders by Deepak in writing, all of the same day. Each part was its own pull request, and all are live.
- **Scrape Studio inside** (#186): the reader of job lists runs in our own worker, in one Durable Object. No key and no computer is needed. [docs/SCRAPE-STUDIO.md](docs/SCRAPE-STUDIO.md)
- **What nobody used is gone** (#187), and the automations that never reached anybody work: alerts about forms, receipts, booking emails and reminders.
- **Jobs found** (#189, migration 0072): remote jobs, several countries, the languages an advert really asks for, posted and posted again, pay. A job goes 7 days after its employer last showed it, and the team can change that number.
- **A code check on every pull request** (#190): `scripts/check-code.sh`, and the settings for CodeRabbit in `.coderabbit.yaml`.
- **Database** (#191 and #193, migration 0073): every kind of record in one page, with edit, archive and delete. What is deleted waits 30 days ([docs/DATABASE-PAGE.md](docs/DATABASE-PAGE.md)). [docs/DATA-MAP.md](docs/DATA-MAP.md) (#192) says what each table and column holds, and a test keeps it right.
- **Accounts without a service** (#194, migration 0074): the team keeps, churns or deletes them, and a person can leave or delete their own account. Nothing goes by itself.
- **Marketing emails** (#195, migration 0075): only to people who said yes, with an unsubscribe link. [docs/EMAIL-MARKETING.md](docs/EMAIL-MARKETING.md)
- **Pages** (#196, #198): the page before stays until the new one is ready, nothing jumps, and every page is compact. Rules 8 and 9 of [docs/LOOK.md](docs/LOOK.md).
- **The advert in the opened job** (#197): read from the employer when somebody opens the job, and never stored.
- Open: a founder publishes the library entry `data-use`, and fills in the company's name and address before the first marketing email.

## 2 January 2027: a lower lowest score for one customer

- Order by Akshay in writing: "Lower it to 75", only for the customer profile of Akshay, a founder. The rule of 30 December (nothing under 85, Deepak) stays for everybody else.
- An owner may now give one customer a lowest ATS score of 75 or 80 on the page of that customer. Not for everybody, not for many, not by copying settings. An admin gets a refusal, and may take it away. [docs/APPLYJET-APP.md](docs/APPLYJET-APP.md#the-lowest-score)
- It counts at every door: upload, Approve, "goes to the form", the form, and the record of the application. The program on the computer goes by the score that the website names.
- A new check, `server/check-low-score.mjs`, and a new test in `applyjet/tests/test_gradharbour_run.py`. No migration.
- Submit by itself (#227, a switch per customer that only an owner turns on) keeps 85 for everybody: a CV of 75 to 84 waits for a person to press Submit. `GRADHARBOUR_SUBMISSIONS_ENABLED` stays false.
