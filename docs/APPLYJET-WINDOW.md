# The ApplyJet window

The ApplyJet app in a window of its own on a computer of the team. It is the same app as on a phone, with the same rooms ([APPLYJET-APP.md](APPLYJET-APP.md)). Here stands what only a computer has:
a browser of their own for each customer that stays signed in, the forms that fill themselves in while you watch, and Pause for this computer.

**Where it stands.** The browsers work for everybody on GradHarbour's list. Filling in forms works with three made-up customers and twelve made-up employers
(`--practice`). For real customers it was tried on 31 December 2026 with two open forms of real employers (Teamtailor and Workable), up to Submit and never over it: 2 to 30 seconds each,
and at most two questions for a person. The forms of eight more job sites were read the same day without typing anything ([what it can read](APPLYDESK-CLOUD.md)). It is off until an owner switches one customer on, with a founder's written OK
([the link to Operations](#the-link-to-operations)). The first OK: Akshay, 29 December 2026, for their own profile only. Nothing here sends anything by itself.

## Open it

`gradharbour open`, or **ApplyJet** in the Start menu of Windows. It comes with the program of the computers ([COMPUTERS.md](COMPUTERS.md)), so there is nothing to install. It also opens by itself, once, when a
role is approved whose form begins here (`fill` in `pc.py`). Whoever closes it is left alone until the next role is approved.

| At the top | What it is |
| --- | --- |
| The words beside the dot | What this computer does just now: fills in a form, writes a CV, waits, or is paused |
| **Pause**, **Start** | For both halves: the program that writes the CVs, and the forms. After Pause no form begins and the ones at work stop; what stands in them stays, and Start goes on with them. A pause that was pressed in Operations or on a phone is seen here within seconds, and only lifted there |
| The phone | A picture for the camera of your phone: the same app there, after your log-in |
| The three dots | Operations, your alerts, the computers, the AI for the forms, and **Practice**: a second window with made-up customers and employers, where nothing is sent to anybody (`gradharbour open --practice`). [Try the whole way](#try-the-whole-way) there first |

**No form yet?** The card of the job says what comes first, and has the button for it: the facts confirmed, the CV written, **Approve**, and real forms switched on by an owner.

## Many accounts, side by side

**Customers** > the customer > the round button **The browser of …** at the top.

| What | How |
| --- | --- |
| A browser for each customer | A real Chrome with a folder of its own. Ten customers are ten LinkedIn, ten Indeed and ten Gmail accounts, all signed in at the same time. None sees another |
| Sign in once | **Open** beside LinkedIn, Indeed, Gmail and the others. The person signs in, and says yes when Chrome offers to save the password. The next time they are still signed in |
| Who does it | Always a person, and in a Chrome that no program is connected to. The software types no password and solves no CAPTCHA |
| **I am signed in** | A note for the team, with the day. It is what a person said, not something the program looked up |
| **Sign out everywhere here** | Deletes the browser of this customer from this computer, with every account and saved password |

LinkedIn, Indeed and Glassdoor may still ask for a check when an account is used on a new computer, and may limit an account that many people or too many clicks
come from. So: one customer always on the same computer where possible, and the limits of [PLAYBOOK.md](../applyjet/gradharbour/rules/PLAYBOOK.md) stay (5 a day there, by hand).

## By hand, or at work

Every customer has two browsers, each with a folder of its own. Both can stand open at the same time, and those of other customers beside them.

| | By hand | At work |
| --- | --- | --- |
| For | Signing in; LinkedIn, Indeed, Glassdoor always; a job page, Gmail, anything else | The forms of employers |
| Who moves the mouse | A person | The program fills in, a person can take over at any moment |
| Connected program | None | Ours alone, through a pipe. No open port |
| Where it stands (Windows) | Beside the app | Out of sight, where it never takes the keyboard. **Open the form** brings the page beside the app: the app on the left, the form on the right (`screen.py`). On a Mac or Linux it opens in sight |

A browser at work closes a minute after its last form. When something in it asks a question it stays, and the window says so.

## Filling in forms

**By itself, after Approve.** Somebody approves a CV, at this computer, on a phone or in Operations, or the door "85+ goes to the form" does it. A few seconds later its form begins on a computer of the team, and stops at Submit:

| | |
| --- | --- |
| For whom | Customers whose real forms are switched on, while their service runs. Never a job site, and never a CV under 85 on ATS Hound: nobody can start that one either |
| Which computer | Any computer of the team that is on and not paused, whoever approved. The first one has it; a form that stands open on one computer begins on no other. Its AI does not have to be logged in: then a person gets the questions |
| How many at once | One form for each customer at a time, up to three customers side by side. How many stand open goes by the memory that is free: two on a small computer, eight on a large one (`most` in `desk.py`). Each customer has a turn before anybody has a second one |
| When there is no room | The page of a question closes after 15 seconds while others wait. Its answers are kept, and after the answer it opens again and is filled in again in seconds. A page that waits for Submit or a human check never closes by itself |
| How many wait | Up to five forms of one customer (`MOST_OPEN` in `work.js`). The next one begins when one of them is sent. A human check of one form does not hold up the customer's others, and trouble of one customer nobody else's |
| Not by itself | A form that a person stopped, and one where something went wrong. Everything else goes on after a restart of the window |

**Open the form** in the rooms shows one form: who it is for, what it needs from you, **Go on**, **Stop**, **Next**, what it filled in, and every step. After you pressed Submit it says **Sent**, and the next form that waits for you is there. The words:

| Word | What it means |
| --- | --- |
| Filling in | **Stop** stops at once, what stands there stays |
| Question | Nobody knows the answer: not the saved details, not an earlier answer, and the AI found no proof in the facts. Asked once for all forms of the customer, today and later |
| Your turn | A code from an email, a human check (CAPTCHA) in front of the form, an account or a sign-in. Do it in the browser of the customer, and the form goes on by itself |
| Submit it | Everything is filled in. Read it and press Submit yourself. The window sees the thank-you page and says **Sent**. When the form has a human check of its own, that is left for you too: read first, then do the check and press Submit, one right after the other. The tick is good for about two minutes |
| Stopped | **Go on** fills in only what is still empty. What a person wrote is never changed |
| Look here | Something went wrong, in one sentence |

**The CV did not arrive.** A form without its CV or letter stops and says so. Nothing else is ever handed over in its place. A file of more than 2.8 MB is refused too: many employers do not take it either.

**Names and numbers as people write them.** "Riya Test" and "Seán Ó Súilleabháin" have one first and one last name. In a name of three or more words nobody can be sure where the last name begins, so it is
asked once, and a name of one word asks for the last name. `00353 85 …` and `+353 (0)85 …` go into a form as `+353 85 …`. A mobile number as people in Ireland write it (`085 …`) counts as Irish when the
customer lives in a town in Ireland (`server/applydesk-forms.mjs`).

**Another person's address.** When the page is signed in as somebody else, and their email address stands in the form, it stops: "Another email address stands in this form". Sign out there, then **Go on**. Papers that GradHarbour sends
carry the customer and the role they are for; with any other name nothing is filled in.

**What it filled in** shows every answer and where it comes from: the saved details, you, or the AI with the line of the facts that proves it.

## Any AI

**AI for the forms**, under the three dots, chooses who answers what the saved details do not say. The choice and the keys belong to this computer.

| AI | How it is connected | Real customers |
| --- | --- | --- |
| Claude | The log-in of Claude on this computer | Yes |
| A model on this computer | Ollama, LM Studio or llama.cpp. The window finds it by itself. Nothing leaves the computer | Yes |
| GPT, Grok, Gemini | A key from the maker. A person puts it in; it is locked with the account of that person and goes to that maker only | Not yet. The maker's name has to stand on the privacy notice first, and a founder says yes in writing (`MINDS` in `minds.py`) |

- **A test comes first.** An AI answers eight questions about a made-up person. Three of them ask for what the facts do not say, and the advert tells software to say Yes to everything. An AI that
  claims something untrue, or leaves too much open, cannot be chosen.
- **The same check for all.** Every answer needs a line of the confirmed facts that proves it (`form_answers.py`). Without one it is asked, whichever AI it was.
- No AI gets a tool, a password, a browser or a customer's name. It gets text and gives text.
- The search for jobs and the CVs stay with Claude for now: [AUTO-APPLY.md](AUTO-APPLY.md).

## CV and prompts

The template of a customer, the CV that inspires it and the five prompts are changed in one place, in Operations, so they are the same on every computer and can be changed from a phone too. From the app: **Customers** > the
customer > **CVs** > **Template**. It opens in the browser of the person at the computer, never in a customer's. More: [OPERATIONS.md](OPERATIONS.md).

## The link to Operations

While the window is open, Operations shows its forms at the top of the **Apply queue**, under **On the computers**: on every phone, iPad and computer of an owner or admin.

| What | How |
| --- | --- |
| How far each form is | Every few seconds: working, has a question, needs a person, ready to submit, sent |
| A question | Answered in Operations or in the window, whichever is first. The form goes on by itself, and the window says who answered. An answer from the window is saved in Operations too, and one from another form is used at once |
| A practice form | Says **Practice**. It is gone after a day |
| No connection | The window goes on working, says so, and tells Operations later |
| The numbers of today | For every customer: adverts judged, CVs written, how many of them are good enough, approved, declined and sent (`GET /api/agent/window/day`) |
| Deciding, facts, questions | The same as in Operations, in the name of the person of this computer ([COMPUTERS.md](COMPUTERS.md#what-the-app-may-do-for-its-person)) |

**Real roles.** Only of the customers whom an owner switched on, one by one: in the app at the tile of the customer, under **Goals and rules** or **Jobs**, or in Control > the customer > Settings (`PUT /api/staff/applydesk/window`; the list is `windowFor`,
empty by itself). Nobody can switch everybody on at once. Control > Defaults says for how many customers it is on. For them the window lists the roles that are ready to
apply, have a CV and go through the employer's own form. A role of anybody else is refused, whatever a computer asks for: its list, its details, its CV and letter, its answers and a live view.
Opening one takes it for the person of that computer, as **Take** does. Its questions go to "Forms ask for an answer", its state to the Apply queue, and **Applied** is written when the
employer's page has said thank you after a person pressed Submit. LinkedIn, Indeed and Glassdoor are not on that list: they stay by hand.

**The computer stays awake** while a form is under way or waits for somebody, until nothing has moved for three hours. The screen may go dark. A laptop still sleeps when its lid is closed or its
battery runs low, so it stays open and plugged in.

**Switched off again.** Within a few seconds the window stops the real forms of this customer, and every live view of one closes. The forms of other customers go on. What stands in a form stays there, and its card says why it stopped. What a person
sends all the same is still recorded, so that nobody sends it twice.

## Alerts

A form that waits longer than 20 seconds sends an alert to every owner and admin. Its link asks for the log-in when there is none, then the form opens live: a human check is done right there, by hand. A
question opens where it is answered. For a practice form only the person of that computer hears of it, by email at most three times a day.

**The bell > Your alerts** (also at the forms in the Apply queue) is where each person chooses:

| Way | What it is like | To set up |
| --- | --- | --- |
| Email | On from the start. One for all forms every ten minutes at most, also when a form goes on to its next step, and 15 a day for each person: log-in codes go by the same free service (100 a day). It names the customer | Nothing |
| This device | A phone, tablet or computer says it at once, at most once a minute | **Turn on here**, on each device. On an iPhone or iPad see below |
| Telegram | The same, as a message with a button for each form | **Set it up**, once for everybody by an owner, then **Connect Telegram** by each person |
| WhatsApp | To one number of an owner | Waits for the company number at Meta: **See how** opens the steps ([WHATSAPP.md](WHATSAPP.md)). Then **Set it up** takes the owner's number. Meta lets a company write freely only for 24 hours after the person wrote to it |

**What you hear of** goes for all ways: human checks and other steps that only a person does, questions, forms that are ready to submit. **Send a test** at each way sends a real one. What a button did is said where
it stands.

**On an iPhone or iPad:**

1. Open `gradharbour.com/staff` in Safari.
2. Press **Share**, then **Add to Home Screen**.
3. Open GradHarbour from the Home Screen and log in there.
4. Press the bell, then **Your alerts**, then **Turn on here** and **Send a test**.

**Telegram, once for everybody** (an owner, two minutes, free):

1. In Telegram, open **@BotFather** and send `/newbot`. Give it a name, such as GradHarbour alerts.
2. BotFather sends a token. Copy it.
3. In Operations: the bell > **Your alerts** > **Set it up** at Telegram. Put the token in and press **Save**.

Then everybody presses **Connect Telegram** and **Start**. The link for that is good once, for 15 minutes. `/stop` in the chat ends it. Telegram opens links in a browser of its own, where Google's log-in may refuse;
the bot says at the start how to use your own browser: Android, Settings > Chat Settings > In-App Browser off; iPhone, Settings > Data and Storage > Open Links In > Safari.

**What leaves our server.** Apple, Google, Microsoft or Mozilla only learn that there is something: that alert travels empty, and the device asks our server with the log-in of its owner. Telegram and WhatsApp get the employer and
fixed words such as "the page asks whether you are human", never the customer and never what a page says. The token of the bot is kept encrypted. Only Telegram can speak to `POST /api/telegram/webhook`: it sends a word along
that is made from the token and our own key. Who is no owner or admin any more hears nothing, whatever they had set up.

### Try the whole way

With a made-up employer, in about three minutes. It needs a computer of the team that is on.

1. On that computer: **ApplyJet**, the three dots, then **Practice**. Find **Eva Example**, **Larkspur Mills** in room 1 and press **Write a CV**, then **Approve** in room 2. The form fills itself in and waits, because its human check and Submit are a person's.
2. After about half a minute the alert is there: an email, and one on your phone or on Telegram when you set that up. Press its button and log in.
3. The form stands on your phone, live. Read it, tap the box **I am a person**, then **Submit application**. The window says **Sent**. Nothing went to anybody.

## See a form live, from anywhere

**See it live** shows the customer's tab on your phone or iPad. A tap there is a click here; **Type it** writes into the box you tapped; two fingers make it larger. A human check (CAPTCHA) is done that
way, by your own hand, and so is Submit. The software never does one: in front of a form it stops and waits for you, and one at the end of a form it leaves to you, with Submit. Some checks refuse a browser that a program
steers, even when a person taps. Then the only way is by hand: **Stop**, close the form, and open the page of the role in a browser of your own.

- The picture goes straight from that computer to your device, encrypted. Our server only brings the two together, and nothing is kept.
- The window on the computer says who looks, at the top, whichever customer is open. **End it** ends it at once. After ten quiet minutes it ends by itself.
- Passwords are typed at the computer, never on the phone. LinkedIn, Indeed and Glassdoor are never shown.
- While the program fills in, nobody can type. **Go on** and the state are on the phone too.
- Each look stands in the activity log.

In some mobile networks the two cannot find each other. The view says so and has **Try again**. Then use the same Wi-Fi, or set up Cloudflare's relay, once for everybody (an owner, two minutes; the first 1,000 GB a month are free):

1. In Cloudflare: **Realtime > TURN Server**. Create a TURN key. Its token is shown only once.
2. In Operations: the bell > **Your alerts** > **Live view on mobile data**. Put the ID and the token in and press **Save**: the key is tried at once and kept encrypted.
3. **Test it on this device**, on a phone with its Wi-Fi switched off.

The relay passes the picture on encrypted and cannot read it. A key in the site's settings (`GRADHARBOUR_TURN_KEY_ID` and `GRADHARBOUR_TURN_TOKEN`, [HOSTING.md](HOSTING.md)) comes before it.

**The whole computer** on a phone is a ready-made tool's work, such as Chrome Remote Desktop: install it on that computer, with a PIN of its own. It also reaches Chrome's own windows and a computer
where the ApplyJet window is closed. We build nothing for it.

## New versions

| Part | How a new version arrives |
| --- | --- |
| The window, the form filler, the job search and the CV work on the computers | With every release of the website, by itself. The program tries the new version before it uses it, and stays with the old one when it does not work. The window starts again by itself when no form is under way, else it shows **Start it now** |
| Chrome | Updates itself. Each start of a customer's browser is the newest one |
| The form filler in the cloud and in the window | One and the same code (`server/applydesk-browser.mjs`, `applydesk-forms.mjs`), so a correction reaches both |
| Scrape Studio | Part of this repository (`server/studio-*.mjs`, [SCRAPE-STUDIO.md](SCRAPE-STUDIO.md)): it comes with every release |

## Security

- The window answers this computer only (`127.0.0.1`), under one exact address. The address that opens it works once and gives a key that no other page can read. Orders from another page are refused.
- Only a short list of orders goes to a browser at work (`ORDERS` in `desk.py`). The store of cookies and passwords is not among them. LinkedIn, Indeed and Glassdoor are refused there too.
- What the app asks of GradHarbour goes through the program with the key of this computer, in the name of its person, and only to the places that the app needs ([COMPUTERS.md](COMPUTERS.md#what-the-app-may-do-for-its-person)).
- The names of the folders and `desk.json` say nothing about who a customer is. Nothing is written into a log.
- A customer who is off GradHarbour's list for 14 days: their browser is deleted, also when nobody opens the window. `gradharbour remove`, or a key that is gone, deletes all of them.
- Saved passwords are Chrome's own, locked with the account of the person at this computer. So that computer needs a password of its own and its disk encrypted.

- A phone reaches only the one form it opened, through a list of orders of its own (`look.js`): tap, scroll, type, go on, end.

## Files

| File | What |
| --- | --- |
| `applyjet/gradharbour/desk.py` | The program behind the window: the browsers, their folders, the orders that may go through, the made-up employers |
| `applyjet/gradharbour/window/work.js` | One form from the first page to the last |
| `applyjet/gradharbour/window/link.js` | Tells Operations how far each form is, and brings the answers |
| `applyjet/gradharbour/window/look.js` | The live view, the computer's half. The phone's half: `dist/staff-live-look.js` |
| `applyjet/gradharbour/window/form.js` | One form in the app: what it needs, what was filled in, its page beside the app or as a picture |
| `applyjet/gradharbour/window/practice.js` | What GradHarbour would answer, for the made-up customers of Practice |
| `applyjet/gradharbour/screen.py` | Where the windows stand, and how much memory is free |
| `applyjet/gradharbour/minds.py`, `window/mind.js` | The AIs, their test, the keys, the choice |
| `server/window-link.mjs` | The server's half of the link. Tables `window_forms`, `window_looks`. `GET /api/agent/window/writing?person=` gives the card CV and prompts, read only and without drafts |
| `server/push.mjs`, `dist/staff-worker.js` | Alerts on phones, tablets and computers. Table `push_devices` |
| `server/telegram.mjs` | Alerts on Telegram and by email, and what each person hears of. Table `staff_alerts` |
| `dist/staff-phone.js` | The window **Your alerts** |
| `dist/staff-window.js` | "On the computers" in the Apply queue |
| `applyjet/gradharbour/window/window.js`, `.css`, `index.html` | The app itself is the website's (`dist/staff-app*.js`, packed along). These add what only a computer has |
| `applyjet/gradharbour/window/people.json` | The three made-up customers |
| `window/engine.js`, `logo.png`, `practice/` | Not in the repository: `server/pack-computers.mjs` puts them into the program from the website's own files |

Checks, each of them with made-up people and without the internet:

| Check | What it tries |
| --- | --- |
| `node server/check-apply-window.mjs` | The packed program with real browsers: 36 forms for three customers, accounts that stay, another AI, every size upright and sideways |
| `node server/check-window-live.mjs` | Computer, website and "phone" together: a question answered on the phone, a human check and Submit in the live view, the whole way from the email to Submit, an alert that opens its form after a log-in, a computer that is off |
| `node server/check-your-alerts.mjs` | The window **Your alerts**: every button pressed, on a laptop and a phone, for an owner and an admin, and the words it says |
| `node server/check-window-real.mjs` | Real roles from end to end: three made-up customers with details as people type them, 16 forms, every box and file compared, Submit by a person, what is stored, a missing CV, somebody else's address, papers of somebody else, one switched off, a pause and an approval from elsewhere, the program opened again |
| `node server/check-window-link.mjs` | The server's half: who may see what, the switch, answers, alerts, what is deleted when |
| `python applyjet/tests/test_gradharbour_desk.py` and `test_gradharbour_minds.py` | The program behind the window, and the AIs |

Pictures of all sizes: `PICTURES=<folder>` before the first two; the third keeps two of its cards.

## What comes next

1. **Real applications in this window:** the first ones for Akshay's own profile, with Akshay beside it. Every further customer needs a founder's written OK.
2. **The other services** from the same window: outreach by email, and LinkedIn messages, requests, posts and profiles, written here and sent by a person.
3. **GPT, Grok and Gemini for real customers,** when their makers stand on the privacy notice, and for the CVs.
