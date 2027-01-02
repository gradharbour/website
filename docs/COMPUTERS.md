# Computers of the team

A teammate adds their own computer once. While it is on, it finds roles and writes CVs for the customers by itself, with the Claude or ChatGPT account of
that person. Ten computers work beside each other: none takes a customer that another one works for. A person still decides on every role and
presses Submit.

## Add a computer

Any ordinary PC does it: Windows 10 or 11 (also on ARM), a Mac, or a Linux with a desktop. It needs no administrator, and nothing has to be there before.

1. **Operations > Team > Computers > Add a computer**, or in the app online **More > Install**. Choose **Windows**, **Mac** or **Linux**.
2. On that computer open PowerShell (Windows) or Terminal (Mac, Linux), paste the line and press Enter. The line is good once and for 30 minutes.
3. After about a minute ApplyJet opens, with the window **This computer** in front. The terminal can be closed.
4. LibreOffice and Claude come by themselves now, each with a bar. Then press **Log in** at Claude and log in with your own account, and tick that
   "Help improve Claude" is off (below). The app asks Claude about a made-up advert by itself, and says **Works**.

That is all a person has to do. **Everything else in the app works from the first minute:** rooms, approving, forms and sign-ins. Only writing waits for
LibreOffice and an AI, and a line above the pages says for which.

**You see each step in Operations and in the app online while it happens,** in the window with the line: done, at work, waits for you, or stopped with the
reason. A computer that stopped half-way also stands in the list, so nobody has to look at that screen. The steps are `COMPUTER_STEPS` in
`server/computers.mjs`, their words are in `dist/staff-add-computer.js`. They are kept with the line and go 90 days after it.

Claude writes the CVs, or ChatGPT: [Which AI works](#which-ai-works). What a form asks can be answered by any AI, also one on the computer itself: [APPLYJET-WINDOW.md](APPLYJET-WINDOW.md#any-ai).

The line is always for the person who made it. An owner's computer begins at once. The computer of an admin waits until an owner presses **Allow** in the
same panel, for 7 days at most; the owners also see it under the alerts. Only owners and admins have computers. Ten lines a day for each person.

**Pasted again,** the line only brings a computer up to date that is on the team already. It keeps its name, its key and what it knows. A computer that was
added before 31 December 2026 goes on with the Python that it has, and nothing is installed there anew.

**Claude accounts.** The customers' CVs go through the account that is logged in. A Claude Team plan has a contract for that and never learns from it.
With a personal plan, "Help improve Claude" has to be off at claude.ai/settings/data-privacy-controls: the program asks for that and does not go on
without a yes.

## What comes on the computer

| What | From | Size of the download | When |
| --- | --- | --- | --- |
| Python 3.12.16, for ApplyJet alone | github.com/astral-sh/python-build-standalone | 22 MB, Linux 31 MB | With the line |
| 11 packages for Python | pypi.org | 6 to 13 MB | With the line |
| The program itself | gradharbour.com | 1.6 MB | With the line |
| LibreOffice 26.2.7, which makes the PDF of a CV | download.documentfoundation.org | Windows 373 MB, Mac 308 MB, Linux 219 MB | By itself, in the app |
| Claude | claude.ai, with its maker's own installer | about 330 MB | By itself, in the app |
| ChatGPT (Codex 0.169.0) | github.com/openai/codex | 114 to 129 MB | When somebody presses **Get it** |

- **What is there already is used and never touched:** a LibreOffice, a Claude or a ChatGPT of the person. A Python of the person is only used when ours can't be loaded.
- **Each file is compared before anybody opens it.** Its version, its size and its SHA-256 stand in the code: Python in `join/windows.ps1` and `join/mac-linux.sh`, LibreOffice and
  Codex at the top of `needs.py`, each with the way to a newer version. Claude is checked by the installer of its maker.
- **No maker hears our name.** The program calls itself `setup/1.0` there, and also when it asks an AI (`OUTSIDE` in `pc.py`). pip and the installer of Claude's maker send their own names.
- **After a break it goes on where it was,** also when the computer was off. A source that gives less than 1 MB a second is left after 15 seconds, and the other one goes on there; when both are slow, the faster one stays. What did not work is tried again after 2, 10 and 30 minutes, then every two hours, or at once with **Try now**.
- **The window opens in Google Chrome.** A Windows without Chrome uses Edge, which does the same work. With neither the app says what to do, and opens afterwards from the Start menu.
- **A Linux without a screen** gets the program without the window. `gradharbour login` logs in to Claude in the terminal there.

## This computer

The window behind the round button with the three dots, in the app on a computer. One row each, with a state and one button: the browser, Claude, ChatGPT, LibreOffice, memory and disk,
starting with the computer, and the version. It opens by itself after the line. Taking a computer off the team is not here: that stays in Operations and in `gradharbour remove`.

**Log in** starts the maker's own program (`claude auth login`, `codex login`). The maker's page opens in the browser of the person, and the app sees by itself that it is done. ApplyJet never asks
for a password, a code or a key, and never sees one. After every log-in the app asks about learning again, because it may be another account. Until somebody ticks the box, nothing about a customer goes to that AI.

`applyjet/gradharbour/needs.py` gets what is missing, `window/computer.js` draws the window. The practice window (`open --practice`) shows it with made-up states and installs nothing.

## Which AI works

Whichever of the two is logged in on the computer, Claude first. When one reaches its limit or its log-in ends, the other one goes on with the same customer from the page where the first one stopped.

| | Claude | ChatGPT |
| --- | --- | --- |
| How it comes on the computer | By itself, after the line | **Get it** in **This computer**. One that is there already is used. Tried with codex-cli 0.169.0 |
| Log in | **Log in** in **This computer**, or `claude auth login` | The same, or `codex login`, with your own ChatGPT account. No key: a log-in with one does not count |
| For whom | Every customer | Only customers whom an owner switched on, one by one. That waits until the privacy notice names OpenAI and a founder says yes in writing |
| Before the first customer | "Help improve Claude" off (above) | "Improve the model for everyone" off, in ChatGPT > Settings > Data controls. It counts for Codex too, and in a personal plan it is on from the start. The program can't see it |

- **Neither can write:** the panel names both reasons, and the orders go back to the other computers. The work goes on by itself at the end of the first limit, or within two minutes after a log-in.
- **Only ChatGPT can write:** customers without the switch wait for Claude, and the others go on. An order for one of them ends with that reason.
- ChatGPT has no hands here either ([On the computer](#on-the-computer)): an answer that came with a tool is thrown away, and the work stops. Codex keeps nothing of a conversation on the computer.

## Several customers at the same time

One when less than 1.5 GB of memory is free, two below 4 GB, else three, and never more than **Control** allows at once. The computer looks when a customer begins. Each of them has a folder of its own, a
conversation of its own with the AI, and programs that read only this one customer (`GRADHARBOUR_ONLY`). LibreOffice and the lists of the job boards work for one after the other.

Each finished CV goes to GradHarbour at once (`run.py send`), so its form can open while the next CV is written. The end of the run sends what did not go.

**Run now** begins beside the others with the next look, within two minutes, when a place is free. **Pause**, `stop` and a limit end all of them: what is ready is sent, and the customers go back. A fault with one customer lets only that one wait.

`now.json` in the folder of the program says what is done at this moment, for the app on the same computer: a line for each customer, with their ID and never a name. The file `wake` beside it is **Start**: the
computer looks at once.

## The email with the steps

The person of a computer gets it by email, from noreply@, in three cases. It holds no line and no key: they sign in and make their own line.

- **The first time:** when an owner gives somebody Admin access. **Email the steps** in the same panel sends it to anybody who may have a computer and has none.
- **Not connected:** no sign for 24 hours, Saturday and Sunday left out. One email for each time it is lost, between 8 and 20 o'clock in Ireland. A paused computer sends none.
- **Needs you:** something stops it for half an hour that only the person there can put right. A limit of Claude or ChatGPT is none of that: it ends by itself.

`computerMails` in `server/computers.mjs`, run by the 5-minute job. **Email the steps** at a computer that is off sends it now.

## What the panel says

| Word | Meaning |
| --- | --- |
| On | It waits for work, and says when it looks again |
| At work | For which customer, and what it does |
| Needs you | Something stops it, in one sentence |
| Waits for Claude, Waits for ChatGPT | The limit of that account is reached, and the other AI can't work there either. Nothing to do: the panel says when it goes on |
| Off | No sign for 5 minutes. Its orders go back to the others after 15 minutes |
| Paused | Somebody paused it here |

**By itself** does the hourly work and the orders. **Only when asked** does orders only (the buttons in Control and in a customer's window). **Paused**
does nothing, and what it held goes back at once. The person of the computer and the owners can change, rename and remove it.

## A form that waits

When a form of an employer asks something the saved details do not say, a computer that is on answers it from the customer's facts, before all its other work and also in the middle of it.
What no fact proves is left for a teammate ([AUTO-APPLY.md](AUTO-APPLY.md)).

## A wish in the app

What somebody says to the ApplyJet app ("make the summary shorter") is answered beside all other work, within seconds ([APPLYJET-APP.md](APPLYJET-APP.md#wishes)). For the app on this
computer, and for one on a phone. The window does it while it is open, else the program that runs all day. One AI at a time is open for it, and it ends five minutes after the last wish.

## Which computer works for a customer

**Start applying** asks for it. **Automatic** gives the customer to the first computer that is free. When one is chosen, the others leave that customer to it
while it is on and can work. When it is off, paused or stopped, the next free one goes on, so nobody waits. What a computer has begun it finishes.

## On the computer

Everything is in one folder: `%LOCALAPPDATA%\GradHarbour`, on a Mac `~/Library/Application Support/GradHarbour`, on Linux `~/.local/share/GradHarbour`. Only Claude lies where its maker puts it. In it, `gradharbour <word>`:

| Word | What it does |
| --- | --- |
| `open` | The ApplyJet window: a browser for each customer that stays signed in ([APPLYJET-WINDOW.md](APPLYJET-WINDOW.md)). `open --practice` with made-up customers |
| `start`, `stop` | Work, and with the computer from now on; no more work until `start` |
| `status` | What it does, and what is wrong |
| `pause`, `resume` | No more work, and on again |
| `test` | Asks the AI about a made-up advert |
| `wishes` | How fast the AIs answer a wish in the app, about somebody made up: haiku and sonnet of Claude, and ChatGPT |
| `login` | Logs in to Claude in the terminal, for a computer without a screen |
| `update` | The newest program now. Otherwise it comes by itself |
| `remove` | Sends what is ready, then takes everything of GradHarbour off the computer, with the Python and the LibreOffice that came with it. Claude stays |

It starts when the person logs in (Windows: an entry in the start-up list; Mac: a LaunchAgent; Linux: an entry of the desktop). A timer of the system looks every 15 minutes whether it
still runs. On a Linux without a screen it works also while nobody is logged in. **Starts with the computer** in **This computer** switches both off. The work of the day has no window. The ApplyJet window is opened by a person, or once by the work when a
form can be filled in ([APPLYJET-WINDOW.md](APPLYJET-WINDOW.md)). The day's work begins only while the
computer is awake, and keeps it awake for the customer it is working on. The window keeps it awake while a form is under way.

**The AI has no hands here.** It gets text and answers with text. Claude starts without tools, connectors and skills, in an empty folder, and the program checks
that before it sends anything about a customer. ChatGPT starts the same way, in a sandbox that can only read (`OFF` and `SET` in `minds.py`). So an advert that tells it to do something can do nothing.
The program itself writes the files, runs the checks (`run.py check`) and sends the CV.

**Nothing of a customer stays, their browser aside.** When a person signed in for a customer in the ApplyJet window, that browser stays until the customer is off the list for 14 days, or until somebody deletes it there. Everything else goes: their folder is deleted when their work is sent, and always when the program starts. A paper that could not be sent waits
24 hours at most. The log and `state.json` name no customer. The key stands beside the other keys in the home folder, readable by that person only.

## One key for each computer

The computer makes its key itself. The website keeps only the SHA-256, with the person it belongs to. The key ends after 90 days and gets a new
one by itself 30 days before. A computer that was off for longer than that is added again. It stops at once when the computer is removed, when the person is no owner or admin any more, or when `remove` runs.
A computer whose key is gone deletes what it has of customers at once, and everything else ten minutes later when the answer is still no.
Keys without a person (a routine) stay in **Keys for ApplyJet** ([AGENT-LINK.md](AGENT-LINK.md)).

## What the app may do for its person

The app on the computer does a short list of what its person does in Operations, so that one screen is enough. `/api/agent/as/<address>` is `/api/staff/<address>`, asked by the person to
whom the key of the computer belongs. There is no log-in and no cookie. The person's access is read again with every request, each address needs the same right as in Operations, and the
activity log has the person's name, with the computer in the details.

| What | Addresses |
| --- | --- |
| Everything on one board | `GET app`, `GET app/list` for the roles behind one of its numbers, and `GET` and `PUT app/rooms` for the way of every job from found to sent |
| Applying | `GET engine`, `POST engine/orders`, `DELETE engine/orders/:id`, `GET` and `PUT candidates/:id/autopilot`, `GET` and `PUT candidates/:id/facts` |
| Jobs found | `GET` and `POST job-fits`: put a suggested job on the list of a customer, or skip it |
| Roles | `GET apply-queue`, `apply-queue/count` and `apply-queue/:id`, `GET` and `POST apply-queue/questions`, `POST apply-queue/decline`, `POST apply-queue/:id/decide`, `/open` and `/gone`, `GET roles/:id` (what happened so far), `GET` and `PUT roles/:id/advert` |
| CVs | `GET cvs/:id`, with `/words`, `/layout`, `/word`, `/letter.docx` and `/letter.pdf`, `POST cvs/:id/files/html`, `/pdf` and `/word` (a file in the layout that is sent), `GET candidates/:id/cv/:id` (the PDF) |
| LinkedIn | `GET` and `PUT candidates/:id/linkedin`, and all below `linkedin/` |
| Emails to HR | `GET outreach`, with `/numbers`, `/people`, `/mails` and `/answers`, `GET` and `DELETE outreach/rounds/:id`, `POST outreach/rounds`, `POST outreach/rounds/:id/plan`, `/start`, `/stop` and `/go`, `POST outreach/mails`, `PATCH outreach/mails/:id`, `POST outreach/answers/:id`, `GET` and `PUT outreach/customers/:id`, `POST outreach/customers/:id/go-on`, `POST outreach/stop-all` |
| Passwords | `GET` and `PUT candidates/:id/vault`, `POST candidates/:id/vault/reveal`, `GET` and `PUT candidates/:id/portal-accounts`, `DELETE candidates/:id/portal-accounts/:id` and `POST` with `/reveal` and `/attention`, `GET candidates/:id/connections`, `GET` and `POST candidates/:id/connect-email` ([PASSWORDS.md](PASSWORDS.md)) |
| Two switches of an owner | `GET applydesk/settings`, `PUT applydesk/window` (real forms), `PUT applydesk/gpt` (confirmed facts may also go to OpenAI), one customer at a time |

Everything else is a 404 and stays in Operations with the person's own log-in: who is on the team and what they may do, computers and keys, what a customer has bought, deleting, the list of people
we never write to, whether HR emails may go out at all, and every other setting. The key of a tool has no person, so it opens none of this.

The list is `APP_PERSON_MAY` in `server/app-person.mjs`. `server/check-app-person.mjs` asks for every line of it once through the app and once in Operations, and compares the answers and the log.

## When something is wrong

| The panel or the window says | Do this |
| --- | --- |
| Claude or ChatGPT is not logged in | In ApplyJet on that computer: **More > This computer > Log in**. One of them is enough |
| A limit is reached | Nothing. The order went back to the others, and the computer goes on when the limit ends, or as soon as the other AI is logged in |
| Claude or LibreOffice is missing | **More > This computer > Get it** there. It is also tried again by itself |
| Windows or the rules of a company do not let something run | Use a computer of your own, or ask who looks after that one. The window with the line says it in one sentence |
| The line was used or is too old | Make a new one. Half a setup goes on where it stopped |
| The new version did not start | Nothing. The old one goes on, and the next version is tried |
| An advert is marked as not readable | The AI gave no usable answer three times. A person reads the advert, the other roles went on |
| Off, but the computer is on | `gradharbour status`, then `gradharbour start` |
| No window comes | `log/window.log` in the folder of the program says how each start went: the browser it took, and after how many seconds the app was there |

The folder `log` tells the rest: `setup.log` (Python and its packages), `get.log` (LibreOffice, Claude, ChatGPT) and `worker.log` (the work). None of them names a customer.

## How it gets a new version

`server/pack-computers.mjs` packs the files of `applyjet/` that Git knows into one zip with every build. Each beat answers with its version. A computer
that has an older one finishes the customers it works for, takes the zip with its key, checks the SHA-256, lets the new program send one
real sign of life and only then uses it. One that did not arrive whole is loaded again after six hours. The old one stays
beside it until then. So a release of the website is a release of the program.

## Left out for now

There is no run in the cloud from this panel: no button, no `cloud.sh` and no secrets for it. A customer's order waits until a computer is on, 24 hours at
most. The way with a Claude Code cloud routine is in [APPLYJET.md](APPLYJET.md) and works as before.

## Tried on clean computers

`.github/workflows/install.yml` goes the whole way on eleven computers of GitHub that have nothing of ours, with Python, winget and Homebrew out of sight. One of them is a Windows with Edge only, on another one somebody
without the rights of an administrator pastes the line, and two are servers without a screen. It runs when a pull request changes something of the way, and by hand (**Actions > Install > Run workflow**).
`scripts/try-install.mjs` does it, with a website of its own and made-up customers: the line in a real shell until the window is open, the icon, the start with the system, LibreOffice and a PDF made with it, Claude and
ChatGPT up to the page of their log-in, six practice forms, a computer from before that gets the new version by itself, and everything off again. Nobody is logged in to an AI there, so somebody stands in for Claude when it writes.

| 1 January 2027 | The line, until the app is open | LibreOffice, until it is ready |
| --- | --- | --- |
| Windows Server 2022 and 2025 | 31 to 62 s. 17 to 41 s of it is PowerShell, which is open already for a person | 55 to 99 s |
| Windows 11 on ARM | 62 to 67 s, 35 s of it PowerShell | 75 to 95 s |
| Mac with Apple's chip | 14 s | 57 to 71 s |
| Mac with an Intel chip | 17 to 53 s, the most of it the very first start of Chrome | 68 to 116 s |
| Ubuntu 26.04 and 22.04 | 5 to 10 s | 11 to 40 s |
| Debian 13 and Fedora 45 without a screen | 5 to 6 s, until it is at work | 13 to 26 s |

The same script tries it on a computer of your own, out of sight and in a home folder that it makes and deletes: `node --no-warnings scripts/try-install.mjs`. It passed on a PC with Windows 11.

**Not tried yet:** a real log-in to Claude or ChatGPT through the app, Debian and Fedora with a desktop, Windows 10 itself (Server 2022 is built the same way), a Windows that lets only apps from the Store run (S mode) or
stops programs that it does not know (Smart App Control), and a Windows without Chrome whose person is logged in there with a Microsoft account.
