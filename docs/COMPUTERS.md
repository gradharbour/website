# Computers of the team

A teammate adds their own computer once. While it is on, it finds roles and writes CVs for the customers by itself, with the Claude or ChatGPT account of
that person. Ten computers work beside each other: none takes a customer that another one works for. A person still decides on every role and
presses Submit.

## Add a computer

1. **Operations > Team > Computers > Add a computer**, then **Windows** or **Mac**.
2. On that computer open PowerShell (Windows) or Terminal (Mac), paste the line and press Enter. The line is good once and for 30 minutes.
3. The line installs what is missing (Python, LibreOffice, Claude) by itself. Then log in to Claude with your own account, in the window that opens. That
   and the note about privacy (below) are all a person has to do.
4. It asks Claude about a made-up advert. When that works, the computer begins.

**You see each step in Operations while it happens,** in the window with the line: done with its time, at work, waits for you, or stopped with the
reason. A computer that stopped half-way also stands in the list, so nobody has to look at that screen. The steps are `COMPUTER_STEPS` in
`server/computers.mjs`. They are kept with the line and go 90 days after it.

Claude writes the CVs, or ChatGPT: [Which AI works](#which-ai-works). What a form asks can be answered by any AI, also one on the computer itself: [APPLYJET-WINDOW.md](APPLYJET-WINDOW.md#any-ai).

The line is always for the person who made it. An owner's computer begins at once. The computer of an admin waits until an owner presses **Allow** in the
same panel, for 7 days at most; the owners also see it under the alerts. Only owners and admins have computers. Ten lines a day for each person.

**Claude accounts.** The customers' CVs go through the account that is logged in. A Claude Team plan has a contract for that and never learns from it.
With a personal plan, "Help improve Claude" has to be off at claude.ai/settings/data-privacy-controls: the program asks for that and does not go on
without a yes.

## Which AI works

Whichever of the two is logged in on the computer, Claude first. When one reaches its limit or its log-in ends, the other one goes on with the same customer from the page where the first one stopped.

| | Claude | ChatGPT |
| --- | --- | --- |
| How it comes on the computer | The line installs it | `npm install -g @openai/codex` (it needs Node.js). Tried with codex-cli 0.169.0 |
| Log in | `claude auth login` | `codex login`, with your own ChatGPT account. No key: a log-in with one does not count |
| For whom | Every customer | Only customers whom an owner switched on, one by one. That waits until the privacy notice names OpenAI and a founder says yes in writing |
| Before the first customer | "Help improve Claude" off (above) | "Improve the model for everyone" off, in ChatGPT > Settings > Data controls. It counts for Codex too, and in a personal plan it is on from the start. The program can't see it |

- **Neither can write:** the panel names both reasons, and the orders go back to the other computers. The work goes on by itself at the end of the first limit, or within two minutes after a log-in.
- **Only ChatGPT can write:** customers without the switch wait for Claude, and the others go on. An order for one of them ends with that reason.
- ChatGPT has no hands here either ([On the computer](#on-the-computer)): an answer that came with a tool is thrown away, and the work stops. Codex keeps nothing of a conversation on the computer.

## Several customers at the same time

One when less than 1.5 GB of memory is free, two below 4 GB, else three, and never more than **Control** allows at once. The computer looks when a customer begins. Each of them has a folder of its own, a
conversation of its own with the AI, and programs that read only this one customer (`GRADHARBOUR_ONLY`). LibreOffice and the lists of the job boards work for one after the other.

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

## Which computer works for a customer

**Start applying** asks for it. **Automatic** gives the customer to the first computer that is free. When one is chosen, the others leave that customer to it
while it is on and can work. When it is off, paused or stopped, the next free one goes on, so nobody waits. What a computer has begun it finishes.

## On the computer

Everything is in one folder: `%LOCALAPPDATA%\GradHarbour`, on a Mac `~/Library/Application Support/GradHarbour`. In it, `gradharbour <word>`:

| Word | What it does |
| --- | --- |
| `open` | The ApplyJet window: a browser for each customer that stays signed in ([APPLYJET-WINDOW.md](APPLYJET-WINDOW.md)). `open --practice` with made-up customers |
| `start`, `stop` | Work, and with the computer from now on; no more work until `start` |
| `status` | What it does, and what is wrong |
| `pause`, `resume` | No more work, and on again |
| `test` | Asks the AI about a made-up advert |
| `update` | The newest program now. Otherwise it comes by itself |
| `remove` | Sends what is ready, then takes everything of GradHarbour off the computer |

It starts when the person logs in (Windows: an entry in the start-up list; Mac: a LaunchAgent). A timer of the system looks every 15 minutes whether it
still runs. The work of the day has no window; the ApplyJet window is opened by a person. The day's work begins only while the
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
| Claude or ChatGPT is not logged in | On that computer run `claude auth login`, or `codex login`. One of them is enough |
| A limit is reached | Nothing. The order went back to the others, and the computer goes on when the limit ends, or as soon as the other AI is logged in |
| Claude or LibreOffice is missing | Paste a new line, it installs what is missing |
| The line was used or is too old | Make a new one. Half a setup goes on where it stopped |
| The new version did not start | Nothing. The old one goes on, and the next version is tried |
| An advert is marked as not readable | The AI gave no usable answer three times. A person reads the advert, the other roles went on |
| Off, but the computer is on | `gradharbour status`, then `gradharbour start` |

## How it gets a new version

`server/pack-computers.mjs` packs the files of `applyjet/` that Git knows into one zip with every build. Each beat answers with its version. A computer
that has an older one finishes the customers it works for, takes the zip with its key, checks the SHA-256, lets the new program send one
real sign of life and only then uses it. One that did not arrive whole is loaded again after six hours. The old one stays
beside it until then. So a release of the website is a release of the program.

## Left out for now

There is no run in the cloud from this panel: no button, no `cloud.sh` and no secrets for it. A customer's order waits until a computer is on, 24 hours at
most. The way with a Claude Code cloud routine is in [APPLYJET.md](APPLYJET.md) and works as before. Linux has no line either: `pc.py run` works there by
hand, but nobody has tried it.

## Tried on a real computer

`node scripts/try-install.mjs` goes the whole way on the computer it runs on, with a website of its own, made-up customers and a home folder of its own: the line from Operations in a
real PowerShell, a real answer of the Claude that is logged in there, a new version that arrives by itself, the window with its practice forms, and removing it. On 28 December 2026 it
passed on Windows 11: installed in 35 to 50 seconds, a new version in 6 seconds, the window on the screen in 6 seconds, everything gone after removing. It found two faults, both put right:
the window stayed open while the program was removed, and removing ended with "The batch file cannot be found."

**Not tried yet:** a Mac, the start-up entry, the timer and the entry in the Start menu of a real home folder, and the installers for a computer without Python or Claude (winget,
claude.ai). Try one Mac first, with `gradharbour test`, before the whole team adds theirs.
