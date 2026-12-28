# The ApplyJet window

One window on a computer of the team for all customers. Every customer has a browser of their own that stays signed in, and the forms of employers
are filled in while you watch. The work asked for by Akshay on 28 December 2026: "logins can be saved for multiple people, even multiple LinkedIn accounts".

**Where it stands.** The browsers work for everybody on GradHarbour's list. Filling in forms works with three made-up customers and ten made-up employers
(`--practice`). Real applications in this window come with a later step ([what comes next](#what-comes-next)). Nothing here sends anything by itself.

## Open it

`gradharbour open`, or **ApplyJet** in the Start menu of Windows. `gradharbour open --practice` opens it with made-up customers: nothing leaves the computer.
It comes with the program of the computers ([COMPUTERS.md](COMPUTERS.md)), so there is nothing to install.

## Many accounts, side by side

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

One Chrome is opened in one of two ways, never both at once.

| | By hand | At work |
| --- | --- | --- |
| For | Signing in; LinkedIn, Indeed, Glassdoor always; anything else | The form of an employer |
| Who moves the mouse | A person | The program fills in, a person can take over at any moment |
| Connected program | None | Ours alone, through a pipe. No open port |

When a form begins, a browser that is open by hand is closed first, politely. When something in it asks a question it stays, and the window says so.

## Filling in forms

**Start all** begins. One form for each customer at a time, three customers side by side (`SLOTS` in `desk.py`). What each card says:

| Word | What it means |
| --- | --- |
| Working | It fills in. **Stop** stops at once, what stands there stays |
| Question | Nobody knows the answer: not the saved details, not an earlier answer, and the AI found no proof in the facts. Asked once for all forms of the customer |
| Your turn | A code from an email, a CAPTCHA, an account or a sign-in. Do it in the browser of the customer, and the form goes on by itself |
| Submit it | Everything is filled in. Read it and press Submit yourself. The window sees the thank-you page and says **Sent** |
| Stopped | **Go on** fills in only what is still empty. What a person wrote is never changed |
| Look here | Something went wrong, in one sentence |

**What it filled in** shows every answer and where it comes from: the saved details, you, or the AI with the line of the facts that proves it.

## New versions

| Part | How a new version arrives |
| --- | --- |
| The window, the form filler, the job search and the CV work on the computers | With every release of the website, by itself. The program tries the new version before it uses it, and stays with the old one when it does not work. The window starts again by itself when no form is under way, else it shows **Start it now** |
| Chrome | Updates itself. Each start of a customer's browser is the newest one |
| The form filler in the cloud and in the window | One and the same code (`server/applydesk-browser.mjs`, `applydesk-forms.mjs`), so a correction reaches both |
| Scrape Studio | A project of its own on its own server (`deepakshebani/scrape-studio`, Railway). Nothing here can update it: [NEW-VERSIONS.md](NEW-VERSIONS.md) |

## Security

- The window answers this computer only (`127.0.0.1`), under one exact address. The address that opens it works once and gives a key that no other page can read. Orders from another page are refused.
- Only a short list of orders goes to a browser at work (`ORDERS` in `desk.py`). The store of cookies and passwords is not among them. LinkedIn, Indeed and Glassdoor are refused there too.
- The names of the folders and `desk.json` say nothing about who a customer is. Nothing is written into a log.
- A customer who is off GradHarbour's list for 14 days: their browser is deleted, also when nobody opens the window. `gradharbour remove`, or a key that is gone, deletes all of them.
- Saved passwords are Chrome's own, locked with the account of the person at this computer. So that computer needs a password of its own and its disk encrypted.

## Files

| File | What |
| --- | --- |
| `applyjet/gradharbour/desk.py` | The program behind the window: the browsers, their folders, the orders that may go through, the made-up employers |
| `applyjet/gradharbour/window/work.js` | One form from the first page to the last |
| `applyjet/gradharbour/window/window.js`, `.css`, `index.html` | What you see. The look is that of Operations ([LOOK.md](LOOK.md)) |
| `applyjet/gradharbour/window/people.json` | The three made-up customers |
| `window/engine.js`, `logo.png`, `practice/` | Not in the repository: `server/pack-computers.mjs` puts them into the program from the website's own files |

Checks: `node server/check-apply-window.mjs` (the packed program, real browsers: 30 forms for three customers, accounts that stay, every size upright and sideways) and
`python applyjet/tests/test_gradharbour_desk.py`. Pictures of all sizes: `PICTURES=<folder>` before the first one.

## What comes next

1. **Any AI:** Claude, GPT, Grok, Gemini or one that runs on the computer itself. Each answer goes through the same check of the facts.
2. **An alert on the phone** when a form waits for a person, and the live tab of that customer on the phone or the iPad, for a code or a check that only a person may do.
3. **Real applications in this window.** They need a founder's written OK, and the details of a role on the computer.
4. **The other services** from the same window: outreach by email, and LinkedIn messages, requests, posts and profiles, written here and sent by a person.
