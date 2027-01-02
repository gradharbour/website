# The ApplyJet app

One place for the job work of the team: every customer, the five services (applying for jobs, tailored CVs, the LinkedIn profile, emails to HR, LinkedIn outreach), what waits for a person, and the forms live.
It is the same app in two places, made of the same files:

| Where | What it can do there |
| --- | --- |
| **On a computer of the team**, in its own window ([APPLYJET-WINDOW.md](APPLYJET-WINDOW.md)) | Everything. It has a browser for each customer: the forms are filled in there, and "Open the form" puts the real page beside the app |
| **On the website**, at `/staff/app`: a phone, a tablet, any browser | Everything but filling in. It sees the forms on the computers live and lends them a hand ([APPLYJET-WINDOW.md](APPLYJET-WINDOW.md)) |

Owners and admins open it: the button "ApplyJet" at the top of Operations, on every page and on a phone too, or `/staff/app`. Whoever is logged in to Operations is logged in there. Everybody else gets the usual refusal. How it gets a window of its own, there and on a computer: [Install](#install).

By voice: [VOICE.md](VOICE.md).

## Its pages

| Page | Address | What stands there |
| --- | --- | --- |
| Rooms, the first page | `#rooms` | The way of every job, from found to sent, all customers side by side, and the goal of the day ("Rooms", below) |
| Customers | `#customers` | Today in six numbers (press one: the roles behind it), one row for each customer with the five services, two weeks of applications, the computers |
| One customer | `#c/<id>/<tab>` | The tabs Jobs, CVs, LinkedIn, HR emails, Outreach, and Passwords ([PASSWORDS.md](PASSWORDS.md)) |
| Your turn | `#turn` | Everything that waits for a person, one thing at a time: forms, facts, answers from HR, CVs, LinkedIn. On a wide screen it stands at the right of every page |
| Live | `#live` | The forms on the computers |
| One form | `#form/<id>` | The link of an alert. It opens that form at once, after the log-in if need be, and is used up by that |
| Install; What runs by itself; Gmail accounts | the round button with the three dots | Windows over every page, described below. In the app on a computer **This computer** stands there in place of Install |

Everything that is set once for a customer (services, details, templates, access, deleting) stays in Operations. The app leads there: `PLACES` in `dist/staff-app.js`.
One part of the details stands here too, because every form goes by it: **Where they look for work**, at the end of the tab Jobs (below).

**The line at the top** says what the computers do just now: who is worked for, **Ready** with the time of the next look, **Paused**, or that no computer is on. A computer that is on and where nobody is logged in to an AI writes no CVs: then the
line says that it **needs you**, and the words under it say what has to be done there. One whose AI is at its limit **rests until** the time at which it goes on by itself. A press that orders work says the same: now, or what it waits for.

## Customers from any country

A customer can live in one country and look for work in up to eight. What counts in one country alone is kept for that country alone: the places, the permission with its last day, sponsorship, and the pay in the
money of that country. The phone number is kept with its country code. The list of all countries, their codes and their money is `dist/countries.js`.

- **Jobs.** Who said their countries gets jobs of these alone, and in each of them of the places named there: "Dublin" of who looks in the USA is the one in Ohio (`server/job-fits.mjs`). Jobs of a country that a
  customer looks in and nobody collects yet show in **What runs by itself** with one button, **Keep them**.
- **Forms.** A question is answered for the country it names, else for the country of the job (`server/applydesk-forms.mjs`). About a country nobody spoke about a person is asked, once, and that answer is kept for that
  country. Pay goes out only in the money of its own country.
- **One person, one form.** Before Submit every name, phone number and email address in the form is compared with the customer it is for. When one belongs to somebody else the form stops, on the computers and in the cloud browser.
- **The same phone number at two customers** is shown to the team, here and in Operations. The customer never sees it.

The rows are the same on the customer's own page, in Operations and here (`dist/land-rows.js`). What is missing for a further country never stops the customer at home. `server/check-countries.mjs` takes ten made-up
customers from ten countries at the same time through details, jobs and the papers of 16 forms, and looks for anything of one in the papers of another.

## Rooms

The first page. Every job goes through five rooms from left to right, and every customer is worked on at the same time. A card always carries the ids of its own customer, role and CV, all read in one question, so nothing can be mixed up.

| Room | What stands there | How it goes on |
|---|---|---|
| 1. Jobs found | suggested jobs, and jobs that wait for their CV. A card says why it waits | "Write a CV", or by itself with "Best jobs get a CV" |
| 2. CV for each job | the CV that is being written, step by step, and finished ones with their ATS Hound score | "Approve", or by itself with "85+ goes to the form" |
| 3. Applying | approved jobs. A computer of the team opens each form and fills it in | by itself, when "Real forms" is on for the customer |
| 4. Needs you | a human check, a question, a form that is ready, a job site such as LinkedIn. The team gets an alert | a person does it. **Submit is always a person's** |
| 5. Sent today | today's applications | |

The strip at the top has a tile for each customer: sent today, on the way, and the goal a day with − and +. A press on a tile shows only that customer, with "Works for them", "Real forms" and "Open". "Goals and rules" (the round button in the first tile) has all of it for everybody in one window.

### An order of your own

In every room a card can be dragged to another place: with the mouse anywhere on it, with a finger by the dots at its corner, or with the arrow keys on them (Home and End: first and last). Escape puts it back.
- The order belongs to the role, so every customer has their own. With all customers on the screen it is one line, and it can hold cards of several customers.
- The computers go by it: the first card is the next one to get its CV, to go through the door of its room, or to have its form filled in. What nobody moved comes after that, the best first ("Needs you": who waits longest). "Your turn" goes by it within each kind of work.
- "Best first" at the end of a room (in "Needs you": "Longest wait first") takes the order of that room back, only for the customers that are on the screen.
- It does not move: what a computer has in its hand right now, which always stands first, and "Sent today".
- It is kept in `own_order` of `applydesk_queue` and `job_fits` (1, 2, 3 …; empty: no place by hand), by `PUT /api/staff/app/rooms {order}` or `{best}` with the ids of the cards, and written down in the activity. A suggested job takes its place along when it comes on the list.

### The lowest score

Nothing under 85 on ATS Hound goes to an employer. That is a founder's rule, and it counts for everybody.

- Only an **owner** may give **one customer** a lower one: 75 or 80. It stands in that customer's settings in Operations, "Lowest ATS score". An admin may take it away, and nobody can set it for everybody or for many at once. Copying the settings of a customer leaves it behind.
- It then counts everywhere for this customer: a CV that is uploaded, Approve, the door to the form, the form itself and the record of the application. The card, the switch ("75+ goes to the form") and "Goals and rules" say that number.
- Where an owner lets ApplyJet press Submit by itself, 85 stays for everybody: a CV of 75 to 84 is filled in and waits for a person, who reads the form and presses Submit.
- It changes no word of a CV. What the confirmed facts do not prove stays out, and a lower score only means that more of the advert is missing in the CV.
- In the code: `ENGINE_ATS_OWN` (`server/engine-settings.mjs`), `atsFloor`, `atsEnough` and `atsFloorOf` (`server/agents.mjs`). `server/check-low-score.mjs` proves it.

### The two doors

- **Best jobs get a CV** is the setting "Jobs found" of the engine (`gh.jobs`: `add` or `suggest`).
- **85+ goes to the form** is "CV to form" (`gh.pass`: `auto` or `person`). It is off until somebody switches it on.

With the second door open a CV goes on by itself only when all of this is true:

- ATS Hound measured it, and it has 85 or more. A CV of 84, or one without a score, never goes, whoever asks. One customer may have a lower score ([The lowest score](#the-lowest-score)).
- The customer is switched on and not paused, the advert was not seen closed, nobody has the role in hand, it needs no person, and it does not look like a role we had before.
- Its jobs are those of the confirmed facts. A CV that names another employer or other dates goes to nobody, and the card says which (docs/APPLYJET.md, "The facts and the CVs that wait"). One that nobody can compare, because its words are not kept and it is older than the facts, waits for a person.
- No new version of it is ordered. Else the old one would be gone before the better one is there.
- The goal of the day still needs it. Counted are the applications of today and what is on its way. The best CV goes first.

The door is tried at every sign of life of a computer, and whenever somebody changes a goal or a rule. All of it is one statement in the database, so two calls at the same moment never let more through than the goal. The diary then names the rule and not a person. More than 20 a day cannot be set here, and a higher goal raises "CVs a day" of that customer too; a lower one does not lower it.

Real forms are switched by an owner only. An admin sees the switch closed.

### CV formats

One customer can have up to three formats of the CV, in order: tab CVs, card "CV formats", or in Operations the tab CVs of the customer, "More than one CV format". Switched off there is one format.

- A CV that waits is read in each of them: `1`, `2`, `3` over its pages, or these keys, or "format two" by voice. That asks nothing and saves nothing, and the score stays, because the words are the same.
- **Approve takes what is shown.** When the files have another look, new ones are made first and then approved, both or nothing. It takes some seconds, and the next CV can be read meanwhile.
- By itself (the second door) only number 1 goes. A CV with files in another look waits for a person, and its card says "Not in format 1".
- Nothing gets mixed up: each approval names the version that was read, and the server takes only a format of the same customer. Two people at the same moment: one counts, the other is told.

Files: `server/cv-formats.mjs`, `dist/staff-cv-formats.js` (the row `1 2 3` and the choice, also for Operations), `dist/staff-cv-pages.js` (draws the pages). The check is `server/check-cv-formats.mjs`.

### When a form needs help

- **A question** is answered on the card. After that the job stands in room 3 again: "the form goes on by itself".
- **"Fill in again"** puts a job back in line whose form was stopped, or that waited for a person while its form was closed. Only for a CV of 85 or more, on an employer's own page, with real forms on, and not while its form is open on a computer.
- **"Reads the page next"**: no program can read the page of a job, so the window of a computer opens it in the customer's browser and reads it there ([APPLYJET-WINDOW.md](APPLYJET-WINDOW.md#an-advert-that-no-program-can-read)). **"Paste the advert"** when that did not help either. **"Add facts"** when the confirmed facts are too thin for a job.

### How it stays quick

The app asks one small question every few seconds. Only when something moved does the page read the rooms, and then it sends the mark of its last answer: while nothing about the rooms happened the server says so after a few rows. How far a computer is comes with the small question. Why a job has no CV yet (`words=1`) reads much more, so the page asks for it at most every five minutes, or right after somebody helped. At most 8 cards of each customer stand in the view of all, and up to 80 a room when one customer is chosen. The numbers above the rooms are always the full ones.

Nothing moves away from under a finger or the mouse: news waits until it rests. A press counts at once, and when the server refuses it the card goes back and the message says why.

### Read the CV

**Read the CV** stands on every card from "Applying" to "Sent", and at the top of the live view: the CV that goes with the form, its cover letter and the advert. Once it was sent it is only read. Where there is no letter yet, **Write the letter** orders it.
Every CV gets its letter along with it (the setting **Cover letter**, `gh.letter`: always, when the advert asks, never). The form takes it only where it has a box for one.

### Skip and the job filter

- **Skip** stands on every card that no computer has in its hand. The card goes at once, and "Undo" stands below for six seconds; only then does the server hear of it (`POST /api/staff/apply-queue/:id/skip`). The role is over for good, also an approved one that was not sent. No reason is kept, so jobs like it do not count for less. That is what "Not this one" is for, which asks why.
- **Filter** (over "Jobs found" and "CV for each job", and in the tab Jobs) sets for one customer or for all: jobs from (`gh.job_days`), the lowest fit (`schedule.min_fit`), only titles with and never titles with these words (`gh.title_only`, `gh.title_never`), and for one customer the places. For all of them only what was changed is saved.
- The filter counts for what is looked for and for what the rooms show. A role outside it stands in no room and not under "Your turn", and the second door does not let it through (`roleOut` in `server/applydesk-autopilot.mjs`). An old one is out also with a CV, unless its CV is newer. So is an old one whose page no program can read, and an approved one that is stuck, because it has no CV or one under 85. An approved job with a good CV goes on. Nothing is deleted: how many are left out is said at the end of "Jobs found", "Show them" in the tab Jobs has them, and a wider filter brings them back.

The check is `server/check-app-filter.mjs`. The age and the places stand in "Goals and rules" too.

"Skip" on the card "Your turn" puts a role behind until tomorrow, on this screen only. It decides nothing, and "Show again" brings it back.

Files: `server/app-rooms.mjs` (the address `/api/staff/app/rooms`, its contract is at the top), `dist/staff-app-rooms.js`, the block "Rooms" in `dist/staff-app.css`. The check is `server/check-app-rooms.mjs`: made-up customers, first the server, then every button in a real browser.

## Install

The first row under the three dots, on the website only. While no computer of the team is on, the first room that is empty offers it too. Two parts:

- **On this device.** The app gets a window of its own and an icon, and stays the online app. Chrome and Edge do it with one press, when they offer it (`beforeinstallprompt`). For Safari, Firefox, an iPhone,
  an iPad and Android there is one sentence, as the menu of that browser names it. What is installed already says so.
- **Let a computer work.** The app on a computer writes CVs and fills in forms. The system of this device is chosen already; **Make the line** makes a line that is good once, with **Copy** and three short
  steps, and each step on that computer is seen live ([COMPUTERS.md](COMPUTERS.md#add-a-computer)). On a phone it says where to do that. The computer of an admin waits for an owner, as in Operations.

Files: `dist/staff-app-install.js`. The words, the steps and the asking are in `dist/staff-add-computer.js`, which Operations uses too. The check is `server/check-app-install.mjs`: this window and **This computer**
([COMPUTERS.md](COMPUTERS.md#this-computer)), every button in a real Chrome.

## What runs by itself

Every automation in one window, each with the time it ran last and how that went: the job pages of all employers, the best jobs for each customer, the CVs and forms of every computer, the Gmail accounts, the emails to HR,
and the jobs of the night. What the hourly check found stands on top, for owners only, because it can name a customer.

**How often the employers are read** is chosen here: weekdays at 06:30, weekdays at 06:30 and 13:00 (Irish time), or only when asked. **Read now** starts one reading at once. It is the same setting as in Operations, Jobs found, Requests.

The window asks once a minute. While a reading runs it asks every 5 seconds, and only for that one number (`?part=jobs`). A page that nobody sees asks nothing.

## The Gmail accounts

All customers in one list. Whoever needs something stands first.

| | What it is | How it stays |
| --- | --- | --- |
| **Read by itself, day and night** | GradHarbour reads the job Gmail in the cloud: what employers answer, and the codes that career pages send ([JOB-MAILBOX.md](JOB-MAILBOX.md)) | One yes at Google. It holds until the customer takes it back, changes the password, or does not use the mailbox for half a year. Every computer may be off |
| **On this computer** | The customer's own browser is signed in to Gmail. It stands in the app on a computer only | One sign-in by a person. Then the browser stays signed in, as many customers side by side as there are |

- **Connect** opens the page of Google beside the app, in that customer's own browser. A person chooses the address and presses Allow. **Email the link** sends the customer an email with the same button.
- **Sign in** opens Gmail there. Above the pages stand **Copy email** and **Copy password** (out of Passwords of the customer) until it is done. A person types: software never signs in at Google.
- **Nobody has to say that it worked.** Chrome writes "Inbox (3) - name@gmail.com - Gmail" on its window, and the program reads that line, no page, no email, no cookie and no password (`applyjet/gradharbour/mails.py`). Written down is yes, another account or no, and when.
- **Another account** in the browser of a customer, or a Gmail that is signed out, is said above every page of the app, with a button that leads there.
- Once a day each Gmail that was signed in is opened for a moment out of sight, one after the other, and closed again. So one that Google signed out is seen before somebody needs it. Not while that browser is in use, and not when the computer is short of memory. **Check all** does it at once.

Files: `server/app-auto.mjs` (the addresses, its contract is at the top), `dist/staff-app-auto.js`, `dist/staff-app-gmail.js`. Checks: `server/check-app-auto.mjs`, and the part `accounts` of `server/check-apply-window.mjs` with three real browsers.

## How it stays in step

Operations, the app on every computer and the app on every phone read and write the same rows. Nothing is kept in the app, and nothing is decided there: a press goes to the same address that Operations uses.

- Every 5 seconds a small question: did anything move, what do the computers do just now, which forms wait, how many wishes wait (`GET /api/staff/app/pulse`). It reads about 20 rows. Every 15 seconds when nobody used the device for 2 minutes and nothing is at work; not at all while the page is not in sight.
- Only when something moved are the numbers read again (`GET /api/staff/app?part=now`, today alone). The two weeks before are read at the start, on a new day and every half hour.
- A box is drawn again only when what it shows is different (`place` in `dist/staff-app-kit.js`). While somebody presses, types or has a list open, it waits; one that waited never draws over a newer one.
- Operations hears of a change within 5 seconds, the customer's own page within 10 (`dist/live.js`). When nobody used them for 2 minutes it is 15 and 30.
- A page that is open when a new release goes out loads itself again (`dist/newer.js`): when nobody touched it for two minutes, or at once when somebody comes back to it. Words that were not saved always stay, and the page waits for them.
- `server/check-app-board.mjs` presses a thing on one screen and measures when it stands on the other: within 8 seconds, or it fails.

## Wishes

Somebody says to the app what shall become of a text ("make the summary shorter"), or a sentence that no button understands ("give everybody with nothing sent today a goal of ten").
The AI on a computer of the team answers within seconds: Claude or ChatGPT, whichever is logged in there ([COMPUTERS.md](COMPUTERS.md#which-ai-works)). The website has no AI and no key for one.

**A wish changes and saves nothing.** The page shows the text before and after, or what is about to happen, and a person says yes. A CV runs all its checks again when it is built.

| Where | Which way it goes |
| --- | --- |
| On a computer | The app asks its own program, and the answer comes back on the same connection (`POST /wish` in `desk.py`). Only the confirmed facts of that customer come from the website |
| On a phone or in any browser | The website keeps the wish until a computer that is on asks for it: the window while one is open, else the program that runs all day ([AGENT-LINK.md](AGENT-LINK.md#wishes)). `POST /api/staff/app/wish` gives an `id`, `GET /api/staff/app/wish/:id` the answer, once and only to the person who asked. When no computer is on, the page says so at once. Without an answer it says so after a minute |

### What a part of the app calls

`host.wish(ask)` is the same in both places. What comes back is always an answer, never an error.

| `ask` | What stands in it |
| --- | --- |
| `{ what: 'text', customer, kind, name, text, wish, most, matchId? }` | `kind`: `cv`, `letter`, `email`, `linkedin`, `note`, `facts` or `answer`. `name`: what the field is called on the page. `text`: as it stands, up to 8,000 characters. `wish`: what was said, up to 500. `most`: the most characters that the new text may have. `matchId`: the role, and the AI reads its advert too |
| `{ what: 'do', wish, world }` | `world` is what the page shows and can do: `{ page, shown, customers: [{ id, name, ... }], fields: [names], acts: [{ act, what, needs }] }`. Whoever is named in `shown` also stands in `customers`. `needs`: `customer`, `field`, `number`, or any other word for a text |
| `{ what: 'ready', customer, matchId? }` | The field for a wish was opened. The AI starts and reads the facts while the person still speaks, so the first wish is as fast as the second. On the website it does nothing |

| Answer | What it says |
| --- | --- |
| `{ state: 'done', text, doubts, by }` | The whole new text. `doubts`: what stands in it, and neither in the confirmed facts nor in the old text, in a word or a few each: numbers, employers, tools, degrees, languages. They stop nothing. `by`: `Claude` or `ChatGPT` |
| `{ state: 'done', acts, say, by }` | Up to 12 acts of the page's own list, each with exactly what it needs, and one sentence that says what will happen. When one of them does not fit, none comes back |
| `{ state: 'no', why }` | Why not, in one plain sentence for the person |

### What always counts

- **Only the wish is an order.** The text, the facts, the advert and the names are data. The AI gets them behind a bar, line by line, and it has no tools. An advert that tells it to do something is not obeyed (`applyjet/gradharbour/rules/WISH.md`).
- **The AI invents nothing.** What the person says themselves ("say that she led a team of five") is written, and comes back as a doubt. A text that is not English has only its numbers checked, and one doubt says so. So does one when the check could not run.
- **No act submits, sends, deletes, signs in, answers a human check or shows a password.** An act with such a name is taken off the list before the AI sees it, on the website and on the computer, and the page refuses it as well.
- **Claude first.** ChatGPT only reads about customers whom an owner switched it on for. A sentence that lists several customers goes to ChatGPT only when it is on for each of them.
- **One customer, one conversation.** Only one is open at a time. It ends five minutes after the last wish, with the next customer, and when the window closes.
- **Nothing stays.** A computer writes down no word of a wish, not in its log either. On the website the text goes as soon as the answer is there, and the answer when it is read. One that nobody came back for goes with the next wish or in the night, and all of them with the deletion of a customer. The backup leaves them out. The activity log has no line, because nothing was changed.

### How fast it is

Measured on 31 December 2026 on a laptop with 7 GB of memory, 13 wishes about somebody made up, from the press until the answer was there:

| | Seconds |
| --- | --- |
| ChatGPT, a new text | 3.3 to 5.0 |
| ChatGPT, a sentence | 3.2 to 4.5 |
| Our own part of it: the page, the facts, the checks | about 0.5 |
| The start of Claude's program (nobody logged in), which `ready` hides | 0.6 to 1.5, and about 190 MB of memory while it is open |
| More from a phone, until a computer hears it | 2 at most |

Claude itself was not measured: nobody was logged in to it there. `gradharbour wishes` on a computer of the team tries haiku, sonnet and ChatGPT and prints the times and the texts. Haiku is used (`MODEL` in `wishes.py`): when it does not keep to the facts there, put sonnet in its place.

Files: `server/app-wishes.mjs` and its table `app_wishes`, the function `wish` in `dist/staff-app-web.js` and in `window/window.js`, `applyjet/gradharbour/wishes.py`, `wish_texts.py` and `rules/WISH.md`.
The checks are `server/check-app-wishes.mjs` for the website and `applyjet/tests/test_gradharbour_wishes.py` for a computer, with stand-ins for both AIs. In a check of the app itself a stand-in is enough: `desk.wishes.Wishes.answer`.

## Who may do what

On the website a person works with their own log-in, as in Operations. On a computer the app works for the person whose computer it is, with the computer's key and never with a password: `/api/agent/as/<address>` is `/api/staff/<address>` asked by that person, for the addresses in `APP_PERSON_MAY` (`server/app-person.mjs`) and no others. Their access is read again with every request, and the activity log has their name.
Access, services, deleting, the team and its computers are not on that list.

## The files

| File | What it is |
| --- | --- |
| `dist/staff-app.js` | The frame: the pages, the news, what every part may ask for |
| `dist/staff-app-kit.js`, `dist/staff-app.css` | Buttons, windows, words, "draw again", and the look, light and dark |
| `dist/staff-app-rooms.js`, `-board.js`, `-turn.js`, `-ask.js`, `-live.js`, `-person.js` | Rooms, Customers, Your turn, what a form asks, Live, one customer |
| `dist/staff-app-jobs.js`, `-cv.js`, `-linkedin.js`, `-hr.js`, `-people.js` | The tabs of a customer. Each has one function, `draw(app, one, box)`. How the LinkedIn work goes: [LINKEDIN.md](LINKEDIN.md) |
| `dist/staff-app.html`, `dist/staff-app-web.js` | The website side: the page, and what it hands to `startApp` |
| `dist/staff-app-auto.js`, `dist/staff-app-gmail.js`, `server/app-auto.mjs` | "What runs by itself" and "Gmail accounts" |
| `dist/staff-app-install.js`, `dist/staff-add-computer.js` | "Install", on the website only |
| `applyjet/gradharbour/window/window.js` | The computer side, which hands over the same things |
| `applyjet/gradharbour/window/computer.js`, `applyjet/gradharbour/needs.py` | "This computer", on a computer only |
| `server/app-board.mjs`, `server/app-rooms.mjs`, `server/app-person.mjs`, `server/app-wishes.mjs` | The numbers and the small question, the rooms and their doors, the app on a computer, what somebody says to it |

`server/pack-computers.mjs` packs the app into the program of the computers by itself: every file that `staff-app.js` names, and every file those name.
A new file of the app needs nothing else. Only the website side stays out.

## Looking at it

```
node server/build.mjs
node --no-warnings scripts/app-show.mjs
```

Then open http://localhost:8874/staff/app. The customers are made up, and nothing leaves the computer.

The checks press every button in a real Chrome and look into the database afterwards: `check-app-board.mjs`, `check-app-rooms.mjs`, `check-app-linkedin.mjs`, `check-app-hr.mjs`, `check-app-install.mjs`, and `check-app-person.mjs` for the computers. `PICTURES=<folder>` keeps a picture of each page at four sizes.
