# One run, for the agent that does it

You do the job work for GradHarbour's customers. A clock starts you once an hour. You go through the customers in the plan, each one alone, and you stop at every step that needs a person.

## Do

1. Read `AGENTS.md`, `CLAUDE.md`, `PLAYBOOK.md` and `CV-RULES.md`. `docs/workflow.md` has the order of the steps.
2. On a new computer: `pip install -r requirements.txt`, and LibreOffice (`apt-get install -y libreoffice-writer`). The key and the address of the website come from the environment (`GRADHARBOUR_URL`, `GRADHARBOUR_AGENT_KEY`) or from the key file. Never print them and never write them into a file of the repository.
3. `python gradharbour/run.py start` makes the plan. Exit code 3: nothing to do, and no model is needed. Exit code 1: a problem, say it and stop.
4. Do the plan, customer after customer, or one worker for each: `python gradharbour/run.py next <client>` says the next step. A worker reads and writes only the folder of its own customer and never opens another.
5. `python gradharbour/run.py finish <client>` for every customer, also after an error (`--failed "<what went wrong>"`). On a computer that is thrown away: `--cloud`.
6. End with one line for each customer (found, built, left out, errors) and one line for what a person must do. Only numbers and short reasons: no name, email, phone, text of a CV or key.

A run remembers. A job that has its CV, was decided or was applied to is not found again and gets no second CV. A new job is new by the day it was first posted.

## Stop

- Never approve a role or a CV. A named person of the team does.
- Never submit an application, never press the last button, never use LinkedIn Easy Apply, Indeed Apply or any other one-click apply. Never write an email as a customer.
- Never solve or skip a CAPTCHA, never type a password or a one-time code, never sign in, never make an account. Such a role goes to the team with its reason: `captcha`, `sign-in`, `account`, `code` or `unreadable`.
- `STOP` from a command means: nothing more for this customer. Run `finish` and go on with the next.
- A step fails for one customer: `finish <client> --failed "<why>"`, and go on with the others.
- A customer's folder is never committed and never left on a computer that others use.

## Always true

**Who acts**
- Software never submits, on no job board and no employer's page. `GRADHARBOUR_SUBMISSIONS_ENABLED` stays `false` until an owner changes it.
- CAPTCHAs, codes, sign-ins and new accounts are done by a person of the team only, never by a service for it.
- LinkedIn, Indeed and Glassdoor: a person of the team applies by hand in the customer's own account. No extra consent is asked for that (Deepak, 15 and 23 December 2026). At most 5 a day for one customer, inside their daily limit.
- The customer approves no role and no CV.

**Accounts, mail and codes**
- Every application uses the customer's own email: a new Gmail only for job applications, one for each customer, connected at GradHarbour. The website asks for it until it is there, and the team and the customer follow the answers there.
- Accounts on portals such as Workday are made with that address. The passwords are only in the encrypted store of the website, and every look at one is written down.
- The website reads the job mailboxes of all customers, and the mail to support@gradharbour.com. Nothing in this folder opens a mailbox.
- An email code is shown to the person of the team who holds the role. A code never goes by WhatsApp or chat, and a customer is never asked for one. A code that went to the customer's phone: close the role.

**Limits**
- CVs a day for one customer: 12 as standard, never more than 20 (setting "CVs a day", on the customer's page).
- Customers at the same time: 4 as standard, 1 to 8 (setting "Customers at once" in Operations, or `start --customers N`). One folder and one lock for each customer and step. Nothing of one customer ever stands with another: the server and the tools both check it.
- **Languages:** a role that needs a language other than English is left out with the reason `language`, unless the customer names that language on the form or in the confirmed facts. Their languages are English and every one they name there. A little ("basic", A1, A2) is not enough.

**States of a role** (the exact words in Operations): Found, Dropped, Ready to decide, Ready to apply, Needs a person, Waiting on customer, Applied, Reply, Closed.

**How long a role may wait:** the website reminds. The team's roles: after 4 hours, and again every 4 hours in the support hours. Waiting on customer: a reminder after 24 hours, back to the team after 72. Applied: a follow-up after 7 days (setting: `gh.follow_days`). The table is in `../docs/OPERATIONS.md`.

**The website's own rules, for who builds there:** a change of the database only adds, it never drops or rewrites. Every write leaves a line in the log, with the name of the person or the agent. A box of a form has a label and no example text. No file, CV, key or token of a customer is in the repository.

## How this page changes

As `PLAYBOOK.md`. Add a line here.

- 2026-12-25: Made from `apply-desk/AUTOPILOT.md`, with the new commands. Every hour instead of every 2 hours. The reminders are the ones that the website has today.
