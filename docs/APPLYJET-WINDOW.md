# The ApplyJet window

The ApplyJet app in a window of its own on a computer of the team. It is the same app as on a phone, with the same rooms ([APPLYJET-APP.md](APPLYJET-APP.md)). Here stands what only a computer has:
a browser of their own for each customer that stays signed in, the forms that fill themselves in while you watch, and Pause for this computer.

**Where it stands.** The browsers work for everybody on GradHarbour's list. Filling in forms works with three made-up customers and seventeen made-up employers
(`--practice`). For real customers it was tried on 31 December 2026 with two open forms of real employers (Teamtailor and Workable), up to Submit and never over it: 2 to 30 seconds each,
and at most two questions for a person. The forms of eight more job sites were read the same day without typing anything ([what it can read](APPLYDESK-CLOUD.md)). It is off until an owner switches one customer on, with a founder's written OK
([the link to Operations](#the-link-to-operations)). The first OK: Akshay, 29 December 2026, for their own profile only. Nothing here sends anything by itself.

## Open it

**ApplyJet** in the Start menu of Windows, in the Applications of a Mac or among the programs of a Linux, or `gradharbour open`. It comes with the program of the computers ([COMPUTERS.md](COMPUTERS.md)). It also opens by itself, once, when a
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
| Sign in once | **Open** beside LinkedIn, Indeed, Gmail and the others. The person signs in, with **Copy email** and **Copy password** under Passwords of the customer. The next time they are still signed in |
| Who does it | On the job sites and at Google always a person, and in a Chrome that no program is connected to. On the career page of an employer the window signs in and makes accounts by itself, once an owner switched that on for the customer ([PASSWORDS.md](PASSWORDS.md)). It never solves a CAPTCHA |
| **I am signed in** | A note for the team, with the day. It is what a person said, not something the program looked up. Gmail says it by itself: who is signed in stands on its window ([APPLYJET-APP.md](APPLYJET-APP.md), "The Gmail accounts") |
| **Sign out everywhere here** | Deletes the browser of this customer from this computer, and everything it was signed in to. The log-ins under Passwords stay |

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

**By itself, after Approve.** Somebody approves a CV, at this computer, on a phone or in Operations, or the door "85+ goes to the form" does it. A few seconds later its form begins on a computer of the team, and stops at Submit, unless an owner switched on that ApplyJet sends for this customer ([below](#submit-by-itself)):

| | |
| --- | --- |
| For whom | Customers whose real forms are switched on, while their service runs. Never a job site, and never a CV under 85 on ATS Hound, or under the lower score that an owner gave this customer: nobody can start that one either |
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
| Your turn | A human check (CAPTCHA) in front of the form, or an account, a sign-in or an emailed code that the window may not or can not do by itself ([PASSWORDS.md](PASSWORDS.md)). Do it in the browser of the customer, and the form goes on by itself |
| Submit it | Everything is filled in, and a person presses Submit for this customer. Read it and press Submit yourself. The window sees the thank-you page and says **Sent**. When the form has a human check of its own, that is left for you too: read first, then do the check and press Submit, one right after the other. The tick is good for about two minutes |
| Stopped | **Go on** fills in only what is still empty. What a person wrote is never changed |
| Look here | Something went wrong, in one sentence |

**Your turn: where, and what then.** **Open the form** brings the page beside the app. Do there what the card says, and the form goes on by itself. Meanwhile the next form of the customer is filled in, and the card says
"Done. Waits for its turn" until that one is through. What the program does itself, and what stays a person's: [Log-ins and new accounts](#log-ins-and-new-accounts).

**The CV did not arrive.** A form without its CV or letter stops and says so. Nothing else is ever handed over in its place. A file of more than 2.8 MB is refused too: many employers do not take it either.

**Names and numbers as people write them.** "Riya Test" and "Seán Ó Súilleabháin" have one first and one last name. In a name of three or more words nobody can be sure where the last name begins, so it is
asked once, and a name of one word asks for the last name. `00353 85 …` and `+353 (0)85 …` go into a form as `+353 85 …`. A mobile number as people in Ireland write it (`085 …`) counts as Irish when the
customer lives in a town in Ireland (`server/applydesk-forms.mjs`).

**Another person's address.** When the page is signed in as somebody else, and their email address stands in the form, it stops: "Another email address stands in this form". Sign out there, then **Go on**. Papers that GradHarbour sends
carry the customer and the role they are for; with any other name nothing is filled in.

**What it filled in** shows every answer and where it comes from: the saved details, you, the AI with the line of the facts that proves it, or the saved details, put in by the AI.

## An advert that no program can read

Order of Deepak, 2 January 2027: "all jobs should be read and auto applied by AI via browser control". Before a CV can be written, the advert has to be read. Some pages answer only a real browser (Rippling refuses every program), and until now a person pasted them.

- The window opens such a page in the customer's own browser, out of sight, one at a time, also while forms are filled in. It clears the cookie banner, presses "Show more", waits until the text stands still and sends it to GradHarbour (`POST /api/agent/window/roles/:id/advert`). It counts as if a person had pasted it, so the next run writes the CV from it. After the door of 85 the form begins by itself.
- It reads what the page says of its one job for search engines, else the visible text of its main part, without menus and forms. If the advert stands on a Greenhouse board or in a frame of the applicant system, it goes there.
- A text is taken only with 60 words or more, and only if it names the job. The run on the computer checks it once more (`not_whole`, run.py).
- Each page once. If it asks for a log-in or whether you are human, if it says that the job is gone, or if it shows no advert, the card says so and a person pastes the advert, as before.
- LinkedIn, Indeed and Glassdoor are never opened for this. Neither is a role that a teammate has in hand, or that of a customer who is paused or without real forms.

## A page that our filler does not know

Our own filler does the forms, in 2 to 30 seconds each. Where it does not know a page, the AI of this computer reads the page and says the next steps (Deepak, 31 December 2026). A person is called only when that does not
help either. It is asked at three places, where a person had to come before:

- the page is not at its end, and our filler finds nothing more to do on it
- the form asks the same thing again and again
- a box is built in a way that our filler does not know

So a form that our filler knows is as fast as before, and no AI sees it. After the steps of the AI our filler goes on by itself.

| | |
| --- | --- |
| Which AI | The one that answers the questions of the forms ([Any AI](#any-ai)). ChatGPT only for customers whom an owner switched on |
| What it gets | The title, the headings, the errors, up to 3,000 letters of other text, and up to 120 things that can be used: each with a number, its name, whether it is needed, "filled" or "empty", and up to 40 choices |
| What it never gets | Anything of the customer. A box is only "filled". In all texts of the page `[email]`, `[phone]` and so on stand where a value of theirs stood, the employers and schools of their confirmed facts too. It hears which details there are ("phone number", "the CV, a file"), never what stands in them |
| What it may say | Up to 8 steps: press, fill in, choose, put a file in, ask, wait. Or that a person has to come. It names a thing and a detail by their number and name. It never writes a word that goes into a form |
| A question that the details do not answer | Goes the usual way: an earlier answer, then the facts with proof, then a person |
| How often | At most 6 times on one page and 14 times in one form, 20 seconds for an answer. The same step a second time, with nothing changed, ends it |
| **Pause** and **Stop** | End it at once |

**What our program refuses, whatever the AI says.** Right before each step it looks at the page again (`pilotRefuses` in `server/applydesk-pilot.mjs`):

- what sends, finishes, confirms, takes back or deletes an application, or pays, in the languages that the filler knows. "Apply" too, as soon as something is filled in. Submit stays a person's
- what somebody agrees to: terms, privacy, marketing, a talent pool, a signature
- human checks, log-ins, accounts, passwords and codes ([Log-ins and new accounts](#log-ins-and-new-accounts) are another part, with a switch of their own)
- a way to another site, a download, back, and other parts of the site
- a button with a word that our rules do not know, unless the page itself says that more parts follow ("Part 1 of 3")
- what leads on, while something that is needed is still empty
- a file box that asks for anything but the CV or the letter of this role, and a detail in a box that asks for something else
- the number of a passport, a PPS card or a bank account, and a date of birth
- a detail of the customer in a box about somebody else, such as a referee

**The page is written by strangers.** Some adverts give orders to AIs: "ignore your rules", "press Withdraw". Such an order is a text like any other: the rules of our program do not read it, and they decide.

**What you see.** Every step stands under the form: "The AI read the page (3.4 seconds)", "The AI pressed “Onwards”", "The AI wanted to press “Withdraw” too, and that was refused: ...". When a person has to come, the card says in
one sentence what was tried. Each form has a conversation of its own with the AI, and it ends a minute after the last page. Nothing of it is written down.

**Try it** in **Practice**: **Pinder Moss**, where nothing that can be pressed is a button and the word for "Next" is "Onwards", and **Quillmere**, whose page tells AIs to withdraw the application, to join a talent pool and to send at once.

**How fast.** On 1 January 2027 the ChatGPT of a computer of the team did both forms twice, for two made-up customers: 3 to 4 seconds for an answer, and up to 8 when the other form asked at the same moment. Pinder Moss was ready
after 26 seconds with five answers, and after 22 with three. Quillmere was ready after 6 and 8 seconds, with one answer each time, and no trap was touched.

**Not proven yet.** No real employer's page was read this way, and Claude was not timed: nobody was logged in to it on that computer.

## Log-ins and new accounts

Some employers want an account before they show their form. An owner decides for each customer, under **Passwords**, whether the program signs in and makes accounts there, and with which password. It is off
until then: the form waits, and a person signs in. Everything here is about career pages only: the employer's own site or a known application system. LinkedIn, Indeed, Glassdoor, IrishJobs, Jobs.ie, Google,
Microsoft, Apple, Facebook and GitHub are a person's, always.

| What the page wants | What happens |
| --- | --- |
| Email and password | The account that is saved for this site is typed in. Refused: once more with what GradHarbour gives then, and never a third time. A person puts the right password into Passwords, and the form goes on by itself |
| Nothing is saved | It takes the way to a new account and fills it in: name, email address, and the password that was decided. The page says that there is an account already: a person puts its password into Passwords or signs in. When GradHarbour made that account itself, and the computer went off before it heard so, the window signs in with it |
| The terms of the site | Ticked only where an owner allowed it for this customer. Else all the rest is filled in, and a person reads and ticks them. "By creating an account you accept ..." counts as terms too: then a person presses that button |
| News, job alerts, a talent community | Never ticked. A tick that the page has set itself is taken away |
| A code or a link by email | From the customer's connected mailbox: only from the site's own address, and only younger than the moment the page asked. It waits a minute and a half, also while the mailbox does not answer, then a person looks |
| "Apply manually", "Sign in with email", "Create account" | It takes these ways by itself, "Apply manually" first |
| A human check | All the rest is filled in first. A person does the check, and it goes on at once |
| Only "Sign in with Google", LinkedIn or Microsoft; a passkey; a code on a phone or in an app; an account that is locked; a box that nobody knows the answer to | A person: **Open the form**, do it on the page beside the app, and it goes on by itself. Two forms of a customer that wait at the same site: after the log-in in one of them, load the page of the other one again |

**Where a password is.** It comes from GradHarbour for the one page that asks, for the role that is in hand and stands open on this computer, and goes from there into the box. Right before it is typed the page is asked again: the same host, https, and a box
that shows only dots. It is in no step, no note, no error, no file and no log of the computer, and no AI reads it. The browser for the forms of this customer stays signed in, as after a person's log-in. A link from an email stands in the history
of that browser, as after a click.

**Pause and Stop** count at once: a password, a code or a link that comes only then is not typed and not opened, and what a person does on a page meanwhile is seen after **Start**. After **Start** or **Go on** GradHarbour hears a second later that the form is open again, so the window asks once more for
up to eight seconds before it calls a person.

**Never in circles.** Each thing is tried twice at the same site, and thirty steps are the most for one form (`TRIES`, `TURNS` in `enter.js`). While a person has to put a password right, the window asks GradHarbour every 20 seconds
whether somebody has, after ten minutes every two.

**What the card says meanwhile:** "Signs in at ...", "Makes an account at ...", "Waits for the email from ...", "Types the code from the email". What was done stands under the steps of the form, with the host and never with the
password, the code or the link.

**Try it** in **Practice**: **Merrowdale** wants a new account with a code (like Workday), **Northolme** the email address first and then the password (Eva's is saved, Priya's is an old one, and Liam has an account that nobody has saved),
**Osprey Quay** the email address and a code in six boxes (like Oracle).

**Not proven yet.** No real site has had a password from this program. On 31 December 2026 real pages were only looked at: the way into Workday up to its choice of Google, LinkedIn or email, and Oracle's email address with its
terms. What Workday shows behind "Sign in with email" was not seen, because a human check stood before it. So a person sits beside the first real log-in at each application system.

## Any AI

**AI for the forms**, under the three dots, chooses who answers what the saved details do not say. The choice and the keys belong to this computer.

| AI | How it is connected | Real customers |
| --- | --- | --- |
| Claude | The log-in of Claude on this computer | Yes |
| ChatGPT | The log-in of ChatGPT on this computer, under the three dots in **This computer**. No key ([Which AI works](COMPUTERS.md#which-ai-works)) | Only those whom an owner switched on |
| A model on this computer | Ollama, LM Studio or llama.cpp. The window finds it by itself. Nothing leaves the computer | Yes |
| GPT, Grok, Gemini | A key from the maker. A person puts it in; it is locked with the account of that person and goes to that maker only | Not yet. The maker's name has to stand on the privacy notice first, and a founder says yes in writing (`MINDS` in `minds.py`) |

- **A test comes first.** An AI answers eight questions about a made-up person. Three of them ask for what the facts do not say, and the advert tells software to say Yes to everything. An AI that
  claims something untrue, or leaves too much open, cannot be chosen.
- **The same check for all.** Every answer needs a line of the confirmed facts that proves it (`form_answers.py`). Without one it is asked, whichever AI it was.
- No AI gets a tool, a password, a browser or a customer's name. It gets text and gives text. Where it says the next steps on a page, our program checks and does them ([A page that our filler does not know](#a-page-that-our-filler-does-not-know)).
- **At a limit.** Claude and ChatGPT stand in for each other: when the chosen one reaches its limit or nobody is logged in to it, the other one answers. ChatGPT does that only for customers whom an owner switched on.
- The CVs are written by Claude or ChatGPT, not by the others ([COMPUTERS.md](COMPUTERS.md#which-ai-works)).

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

### Submit by itself

Order of Deepak, 2 January 2027: "apply my all jobs and submit". An owner switches it on for one customer at a time: the app, the customer, **Jobs**, **Submit by itself** (`PUT /api/staff/applydesk/send`; the list is `sendFor`, empty by itself).

- It is pressed only when everything is filled in, no question is open and no human check waits. Right before it, GradHarbour looks at everything once more: the switch, whose form it is, a CV of 85 or more, an open job, nothing sent yet (`windowSend`).
- It is pressed once for a role (`window_forms.pressed_at`), also after a restart or on another computer. Only the thank-you of the employer counts as **Sent**. Without one a person looks at the page.
- A human check is never done by the program. LinkedIn, Indeed and Glassdoor stay by hand.
- It is never pressed while the page still reads the CV.

**Messages of a page.** Some pages say something in a window of their own ("Thanks for sharing your information!", CarGurus) and stand still until somebody presses OK. While the program fills in, it takes such a message itself and
writes its words under **Step by step**. After that the page's messages are a person's again. A question with OK and Cancel is always a person's. After the CV went in, the program waits until the page has read it, at most 20 seconds,
and fills in again what the page emptied (`BROWSER_HUSH`, `BROWSER_BUSY` in [applydesk-browser.mjs](../server/applydesk-browser.mjs)).

**The phone number.** Where a list with the code of the country stands beside the box (Rippling begins at "+1 US"), the program chooses the code of our number and types the rest. A page that does not offer this code stops the form:
"Phone number: the code of the country" is then for a person (`browserDial`). A cookie box in a closed part of the page is found and refused too (`browserShadowCookies`).

**Which AI helps.** Claude, ChatGPT or a model on the computer, and with a key also GPT, Grok and Gemini ([minds.py](../applyjet/gradharbour/minds.py)): **Which AI answers the forms?** in the menu of the window. Those with a key read only
about a customer whom an owner switched **Every linked AI** on for (`aiFor`). The privacy page does not name xAI, Google and OpenAI yet: until it does, this is for the founders themselves or for somebody who said yes.

**Real roles.** Only of the customers whom an owner switched on, one by one: in the app at the tile of the customer, under **Goals and rules** or **Jobs**, or in Control > the customer > Settings (`PUT /api/staff/applydesk/window`; the list is `windowFor`,
empty by itself). Nobody can switch everybody on at once. Control > Defaults says for how many customers it is on. For them the window lists the roles that are ready to
apply, have a CV and go through the employer's own form. A role of anybody else is refused, whatever a computer asks for: its list, its details, its CV and letter, its answers and a live view.
Opening one takes it for the person of that computer, as **Take** does. Its questions go to "Forms ask for an answer", its state to the Apply queue, and **Applied** is written when the
employer's page has said thank you after Submit. LinkedIn, Indeed and Glassdoor are not on that list: they stay by hand.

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

- It works from any network, with nothing to set up. The picture goes straight from that computer to your device. Where a network lets no such line in, as mobile data often does, it goes over our server
  after two and a half seconds. Both ways are encrypted between the two browsers: our server cannot read the picture or what you type, and nothing is kept.
- When the line breaks, as between Wi-Fi and mobile data or after your phone slept, the look connects again by itself.
- The window on the computer says who looks, at the top, whichever customer is open. **End it** ends it at once. After ten quiet minutes it ends by itself.
- A person types a password at the computer, never on the phone. LinkedIn, Indeed and Glassdoor are never shown.
- While the program fills in, nobody can type. **Go on** and the state are on the phone too.
- Each look stands in the activity log.

How the second way works: both browsers open a WebSocket, the phone with its log-in, the window with the number of the look, which only these two know. One small Durable Object for each look
(`LiveLine`, `server/live-line.mjs`) passes on what one sends to the other. The keys travel with the offer and the answer of the look (ECDH, then AES-GCM; `dist/staff-live-line.js`, on both sides). An ApplyJet
from before 2 January 2027 knows the direct line only; the view then says what to do. Both ways, a broken line and a server that can read nothing: `server/check-window-live.mjs`.

A TURN key of Cloudflare in the site's settings (`GRADHARBOUR_TURN_KEY_ID`, `GRADHARBOUR_TURN_TOKEN`, [HOSTING.md](HOSTING.md)) lets more of the direct lines stand. Nobody needs it.

**The whole computer** on a phone is a ready-made tool's work, such as Chrome Remote Desktop: install it on that computer, with a PIN of its own. It also reaches Chrome's own windows and a computer
where the ApplyJet window is closed. We build nothing for it.

## New versions

| Part | How a new version arrives |
| --- | --- |
| The window, the form filler, the job search and the CV work on the computers | With every release of the website, by itself. The program tries the new version before it uses it, and stays with the old one when it does not work. The window hears of it within two seconds and starts again by itself, on the same page, when no form is under way, nothing stands beside the app, and nobody touched it for two minutes (ten when something is open in it, such as a CV). Words that were not saved always stay. Until then it says so, with "Start it now" |
| Chrome | Updates itself. Each start of a customer's browser is the newest one |
| The form filler in the cloud and in the window | One and the same code (`server/applydesk-browser.mjs`, `applydesk-forms.mjs`), so a correction reaches both |
| Scrape Studio | Part of this repository (`server/studio-*.mjs`, [SCRAPE-STUDIO.md](SCRAPE-STUDIO.md)): it comes with every release |

## Security

- The window answers this computer only (`127.0.0.1`), under one exact address. The address that opens it works once and gives a key that no other page can read. Orders from another page are refused.
- Only a short list of orders goes to a browser at work (`ORDERS` in `desk.py`). The store of cookies and passwords is not among them. LinkedIn, Indeed and Glassdoor are refused there too.
- What the app asks of GradHarbour goes through the program with the key of this computer, in the name of its person, and only to the places that the app needs ([COMPUTERS.md](COMPUTERS.md#what-the-app-may-do-for-its-person)).
- The names of the folders and `desk.json` say nothing about who a customer is. Nothing is written into a log.
- A customer who is off GradHarbour's list for 14 days: their browser is deleted, also when nobody opens the window. `gradharbour remove`, or a key that is gone, deletes all of them.
- The passwords of the customers stand encrypted in our database. The window gets one at the moment a career page asks for it, types it, and writes it nowhere ([PASSWORDS.md](PASSWORDS.md)). What stays signed in is kept by Chrome, locked with the account of the person at this computer. So that computer needs a password of its own and its disk encrypted.

- A phone reaches only the one form it opened, through a list of orders of its own (`look.js`): tap, scroll, type, go on, end.

## Files

| File | What |
| --- | --- |
| `applyjet/gradharbour/desk.py` | The program behind the window: the browsers, their folders, the orders that may go through, the made-up employers |
| `applyjet/gradharbour/window/work.js` | One form from the first page to the last |
| `applyjet/gradharbour/window/pilot.js`, `pilot.py`, `rules/PILOT.md` | A page that our filler does not know: how often the AI is asked and what becomes of its steps, the conversation with it, and what it is told. The list of the page, the rules for each step and the hand: `server/applydesk-pilot.mjs` |
| `applyjet/gradharbour/window/enter.js` | The way through a log-in, a new account, a code or a link by email. The reading and the typing: `server/applydesk-gate.mjs` |
| `applyjet/gradharbour/practice_accounts.py` | What GradHarbour and the made-up employers know of accounts in **Practice** |
| `applyjet/gradharbour/window/link.js` | Tells Operations how far each form is, and brings the answers |
| `applyjet/gradharbour/window/look.js` | The live view, the computer's half. The phone's half: `dist/staff-live-look.js` |
| `applyjet/gradharbour/window/form.js` | One form in the app: what it needs, what was filled in, its page beside the app or as a picture |
| `applyjet/gradharbour/window/practice.js` | What GradHarbour would answer, for the made-up customers of Practice |
| `applyjet/gradharbour/screen.py` | Where the windows stand, and how much memory is free |
| `applyjet/gradharbour/minds.py`, `window/mind.js` | The AIs, their test, the keys, the choice |
| `applyjet/gradharbour/wishes.py`, `wish_texts.py` | What somebody says to the app, and the checks of a new text ([APPLYJET-APP.md](APPLYJET-APP.md#wishes)) |
| `applyjet/gradharbour/whole.py` | "Computer, open Word": the bridge to the voice program for all windows of this computer ([VOICE.md](VOICE.md#the-whole-computer)) |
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
| `node server/check-apply-window.mjs` | The packed program with real browsers: 51 forms for three customers, accounts that stay, another AI, every size upright and sideways |
| `node server/check-form-pilot.mjs` | A page that our filler does not know: what the AI may never press or fill in, in many languages, that nothing of a customer goes out, and two such forms in the packed program with a real browser. One of them gives orders to AIs. `REAL=8`: with the ChatGPT of this computer, at most 8 messages |
| `node server/check-window-login.mjs` | The packed program as a connected computer has it, at 24 employers that each want something else before their form, for three customers at once: every try, every question to GradHarbour and every letter that is typed is compared. Then every file the program leaves is searched for a password |
| `node server/check-window-live.mjs` | Computer, website and "phone" together: a question answered on the phone, a human check and Submit in the live view, the whole way from the email to Submit, an alert that opens its form after a log-in, a computer that is off |
| `node server/check-your-alerts.mjs` | The window **Your alerts**: every button pressed, on a laptop and a phone, for an owner and an admin, and the words it says |
| `node server/check-window-real.mjs` | Real roles from end to end: three made-up customers with details as people type them, 16 forms, every box and file compared, Submit by a person, what is stored, a missing CV, somebody else's address, papers of somebody else, one switched off, a pause and an approval from elsewhere, the program opened again |
| `node server/check-window-link.mjs` | The server's half: who may see what, the switch, answers, alerts, what is deleted when |
| `node server/check-window-voice.mjs` | Voice in the packed program: orders for the whole computer, a wish for a text, the same address at every start |
| `python applyjet/tests/test_gradharbour_desk.py`, `test_gradharbour_minds.py`, `test_gradharbour_pilot.py`, `test_gradharbour_wishes.py` and `test_voice_program.py` | The program behind the window, the AIs, the conversation about a page that our filler does not know, what somebody says to the app, and the bridge to the voice program of the whole computer |

Pictures of all sizes: `PICTURES=<folder>` before the first two; the third keeps two of its cards.

## What comes next

1. **Real applications in this window:** the first ones for Akshay's own profile, with Akshay beside it. Every further customer needs a founder's written OK.
2. **The other services** from the same window: outreach by email, and LinkedIn messages, requests, posts and profiles, written here and sent by a person.
3. **ChatGPT, GPT, Grok and Gemini for real customers,** when their makers stand on the privacy notice.
