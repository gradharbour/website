# Passwords: the log-ins of a customer

Many career pages let nobody apply without an account. Here a founder decides which password a new account gets, the ApplyJet window signs in with it, makes the accounts that are missing, and puts in the code that a
career page sends by email. The passwords stand encrypted in our database, one place for the app and for Operations (Deepak, 31 December 2026).

**It is off until an owner switches it on, one customer at a time.** Without it a person signs in, with the log-in from here.

## Where it is

| Where | What stands there |
| --- | --- |
| The ApplyJet app, a customer, tab **Passwords** (`/staff/app#c/<id>/keys`) | New accounts at the top, the saved accounts below |
| Operations, a customer, **Account**, **Job accounts** | The same, and **Link for the customer**: they type a log-in in themselves ([APPLYDESK-CLOUD.md](APPLYDESK-CLOUD.md), Connections) |

Both read and write the same rows, so a press in one shows in the other.

## What is decided for a customer

| | |
| --- | --- |
| **One password for all** | You choose it. Every new account gets it: 8 characters or more, with a small letter, a capital letter, a digit and a sign. Many sites take 16 at most. Use it nowhere else: it goes to every career page, so whoever steals it at one site can try it at all of them. It can never be the password of the customer's Gmail |
| **A strong one for each site** (safer) | The server makes one of its own for each new account: 16 characters, letters, digits and a sign that career pages take. Nobody has to know it. It stands under the saved accounts |
| **Signs in and makes accounts by itself** | An owner's switch. It needs the password (or "a strong one for each site") and the customer's job email |
| **Accepts the terms of the career page** | An owner's second switch, for new accounts only. Without it the form stops at the terms and asks |
| **Codes sent by email** | They are read in the job Gmail that the customer connected ([JOB-MAILBOX.md](JOB-MAILBOX.md)). **Connect it** sends them the email with the button. Mail that is only forwarded to us is not enough: then a person puts the code in |

An admin may choose the password. The two switches move only for an owner.

## What the window does by itself

Only for a role that somebody approved, while its form stands open on this computer, and only on a career page: the employer's own site, or an application system that employers rent (Workday, SuccessFactors, iCIMS and about 40 more).

1. The page asks for an account. The window asks our server for the log-in of this very page, types it and signs in.
2. There is none yet: the server saves a new one first, then the window makes the account with it.
3. The site knows this email already, but we have no password for it: the account "Needs attention", and a person puts the right password in.
4. The site sends a code or a link: it is read in the customer's Gmail and typed in, or opened. It counts only when it came after the page asked, from a sender that is proven and belongs to this page.
5. The site refuses a password twice: it is not tried a third time. The account "Needs attention". Once somebody has put the right one in, the form goes on by itself.

**Always a person:** LinkedIn, Indeed, Glassdoor, IrishJobs, Jobs.ie and every other job site, Google, Microsoft, Apple, Facebook and GitHub, "I am human" checks, codes on a phone, pages with only "Sign in with …", and **Submit**.
For those there are **Copy email**, **Copy password** and **Open**. Boxes for marketing, job alerts and talent pools are never ticked.

## The saved accounts

| It says | What it means |
| --- | --- |
| **Works** | The window signed in with it since it was saved |
| **New** | Saved, and not used yet. "The site has not said yes yet": the window has it for an account that it is making just now |
| **Saved** | For a person: Gmail and the job sites. No program ever gets it |
| **Needs attention** | With its reason. No computer uses it until somebody presses **Change** and puts the right one in, or **It works again** |

**Add account** saves one that exists already: choose the site, or paste the address of the career page. **Delete** forgets the log-in here; the account on the site stays.
Where many employers share one address (`jobs.dayforcehcm.com/acme`), each of them has a log-in of its own.

## Who sees a password

- An owner and an admin: every one.
- Somebody of the team who holds a role of this customer: the log-ins of this customer, but not the Gmail. With the access **Applications** only the one of the site of that role, and never the password for new accounts.
- Nobody while the applications of the customer are paused, or after they asked us to delete their data.
- **At most 20 different ones within an hour for one person**, in the app and in Operations together. A stolen key of a computer can not empty the vault at one go. After that it says so, and the activity log has the line "Portal password limit reached".
  Was it not you? The line names the computer it came from. Take that computer away under Team, **Computers**, the three dots, **Remove**: its key ends at once.

A password leaves our server in three ways and no other: somebody presses Show or Copy at a saved account, somebody does so at the password for new accounts, or the window gets the one for the page it has open. It never stands in a list,
an export, an email, an error or a log. The activity log has every look, every change and every step of the window with the site, and never the password, the code or the link.

## Where they stand, and how long

- AES-GCM, sealed for this customer and this site, so a row that is copied to another customer does not open. The key is `GRADHARBOUR_PORTAL_VAULT_KEY`, a secret of the Worker. The nightly backup holds only what is sealed.
- **A new key**, when somebody else may know the present one: put the present one into `GRADHARBOUR_PORTAL_VAULT_KEY_OLD`, the new one into `GRADHARBOUR_PORTAL_VAULT_KEY`, and raise `GRADHARBOUR_PORTAL_VAULT_KEY_VERSION` by one (where it is
  not set it counts as 1, so write 2). The 5-minute check seals three rows of this page again each time, about 36 an hour. Other things hang on the same key: connected Gmails and forwarding addresses go on opening with the old one, so it stays
  until they were connected anew, and alerts on phones and the bot for Telegram have to be set up again.
- They are deleted 30 days after the last service of the customer ended, 30 days after the last change for somebody who never had a paid service, and at once with the customer's account. The two switches go with them.

## A founder, once

1. In Cloudflare, Worker `www`, **Settings > Variables and Secrets**: `GRADHARBOUR_PORTAL_VAULT_KEY`, 32 characters or more, made by a password manager and kept there too: without it no saved password opens again. The page says so when it is missing.
2. **Before the first switch goes on:** `dist/privacy.html`, `dist/terms.html` and `server/knowledge-seed.mjs` still promise that only a person signs in at career pages. They need new sentences first, with a founder's
   written OK. The proposed words stand in the pull request that brought this page, and the question before the switch says so until then (`vaultWords` in `dist/staff-lists.js`).
3. For each customer, under **Passwords**: choose "One password for all" or "A strong one for each site", press the two switches, and **Connect it** at "Codes sent by email".

## When the window stops

| It says | Do this |
| --- | --- |
| Signing in by itself is not switched on for this customer | An owner switches it on, or a person signs in |
| No password for new accounts is chosen for this customer | Choose one under Passwords |
| This customer has no job email yet | Details of the customer, "Email for applications" |
| No Gmail is connected for this customer | Put the code in by hand. **Connect it** saves that the next time |
| The site refused this password twice | **Change** at the account, with the right one |
| An account exists there already | **Change** at the account with its password. Nobody knows it: "Forgot password" on the site, by hand |
| This page is neither the employer's own site nor a known application system | A person signs in there. Is it a system that many employers use, it belongs in `LOGIN_SYSTEMS` (`server/window-login.mjs`) with its own domains |
| Many employers share this address | A person signs in there. In the list above it can be saved with the whole address of the employer's own page |
| The mailbox could not be read | It asks again by itself. For a longer time: look at the job mailbox of the customer |

## The addresses

For a person, in Operations below `/api/staff/` and in the app below `/api/agent/as/`:

| Address | What it does |
| --- | --- |
| `GET candidates/:id/vault` | `{ ready, mayChange, signsIn, acceptsTerms, way, hasPassword, email, mailbox, codes, version }`. Never the password |
| `PUT candidates/:id/vault` | `{ version, signsIn, acceptsTerms, way, password }`, each but `version` only when it changes. Somebody else was faster: 409 |
| `POST candidates/:id/vault/reveal` | `{ password }` of new accounts, `no-store` |
| `GET` and `PUT candidates/:id/portal-accounts`, `DELETE …/:accountId`, `POST …/:accountId/reveal` and `/attention` | The saved accounts |

For the window, with the key of a computer that belongs to an owner or an admin, one role at a time (`server/window-login.mjs`):

| Address | Answer |
| --- | --- |
| `POST /api/agent/window/roles/:matchId/login` `{ url, want: "in" or "new" }` | `{ host, email, password, isNew, terms }`, or `{ none: true, terms }` when there is no log-in yet. `host` is for showing only: it can differ from the page's |
| `POST …/login/said` `{ url, how: "in", "made", "refused", "exists" or "closed" }` | `{ again }`: may it try once more? |
| `POST …/code` `{ url, since }` | `{ code }`, `{ link }`, both, or `{ none: true }`. `since` is the moment before the page asked, and never counts for more than 30 minutes |

409 has a sentence for the person at the computer. It is not written into the log, because the window asks again until the person has helped.

## Files and checks

`server/applydesk-vault.mjs` (what is saved, who sees it), `server/window-login.mjs` (what a computer gets), `dist/staff-app-keys.js` (the tab), `dist/staff-customer-account.js` (Operations), the words of both in `vaultWords` (`dist/staff-lists.js`),
the tables `applydesk_portal_accounts` and `customer_vaults`.

`node server/check-app-vault.mjs` asks for all of it with made-up customers, employers and passwords: first every rule on the server (`PART=rules`, without a browser), then every button in the app and in Operations.
`server/check-applydesk-vault.mjs` has the older rules of the saved accounts. `node server/check-window-vault.mjs` lets both sides meet: this vault, and the packed program of a computer with a real Chrome, at made-up
employers on the same computer.
