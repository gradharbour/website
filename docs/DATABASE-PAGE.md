# The Database page

Operations > Company > Database, for owners and admins. It shows everything the site keeps about people and their work, sorted into lists, to find it, change it, put it away and delete it. Ordered by a founder on 30 December 2026.

## What is on it

| Group | Lists |
| --- | --- |
| People | Customers, Accounts without a service, Leads, Contacts, Companies, HR contacts, Calls, Early sign-ups |
| Messages | Website messages, Customers' messages, Support emails, WhatsApp chats, Inbox replies |
| Emails | Emails we approve, Emails to customers, HR emails, Marketing emails, Automatic emails |
| Jobs | Jobs found, Roles for customers, Applications, Employer updates |
| Files | Customers' own CVs, CVs we wrote |
| Team | Tasks, Activity log |

- **Customer or account:** who has a service, or had one, is a customer. Who signed up and never had one is under "Accounts without a service": new, used this month, unused for a month, unused for 6 months, kept. The team keeps, churns or deletes them. [More below](#accounts-without-a-service).
- **Search all data** goes through every list. Inside a list it looks through that list only. Accents and capital letters do not matter.
- **In use, Archived, Deleted, All** choose which records a list shows. The small buttons below choose a state, such as New or Closed.
- **A record** opens at the side: its facts, its text, the messages under it, and what hangs on it. "Everything about ..." lists all we have about that person, by their account, every address and every phone number we know of them. "Open in ..." leads to the page where the work with it is done.
- A customer's window (Account tab) and a person in Contacts have a button "All data" that leads here.
- What is on screen stands in the address, so Back, Forward and a link do what one expects.
- **Storage** says how much the records take of the 500 MB we have, how many files there are and how much they hold (as the last daily backup found them), and when the last backup was made.

## What can be done

| Act | What it means |
| --- | --- |
| Edit | Changes the fields the team may change. When somebody else changed the record meanwhile, nothing is written over: the page says so and shows what is there now |
| Archive | The record leaves the lists, the badges and the automations. It still counts in statistics, and a customer still sees what is theirs |
| Delete | It is gone from everywhere at once, and can be put back for 30 days. After that the nightly run removes it for good |
| Put back | It stands where it stood before |
| Delete for good | At once and for ever, for something that is under Deleted |

- Admins archive, edit and put back. Only an owner deletes.
- "Delete" on a website message, a task and a company, on their own pages, puts them into the same place for 30 days.
- Some records cannot be changed, archived or deleted here, and the page says why. An application, a CV and an employer's update are what a customer was told; an HR email says what we wrote to whom; the activity log is never changed.
- **A customer goes with everything of theirs**: CVs, roles, applications, messages, emails. Owners only, the address of the account is typed, and a service that still runs is taken away first. This is the same deletion as for a request of a customer (OPERATIONS.md, "Deleting a customer"), and it cannot be undone.

## Accounts without a service

Somebody signed up and never had a service. The list says when each of them was here last. **Nothing happens to such an account by itself: the team decides.** Tick one or many, or open one:

| Act | What it means | Who |
| --- | --- | --- |
| Keep | Somebody looked at it, and it stays. It stands there as "Kept", so the team sees which ones still wait for a decision | Owners and admins |
| Churn | It is gone for now: out of Customers, the daily lists and their numbers, and without automatic emails. Everything of theirs stays, and Contacts still knows them. Logging in brings it back | Owners and admins |
| Delete | It leaves every list at once and goes for good 28 days later, with everything of theirs. They get an email about it after ten minutes, so Undo comes first. "Keep" or logging in keeps it | Owners, and never for the account of a teammate |
| Email | Writes one email with tips or an offer to the ticked accounts. It goes only to those who agreed ([EMAIL-MARKETING.md](EMAIL-MARKETING.md)) | Owners and admins |

"Undo" in the message gives an account what it had before.

The person decides too, in their dashboard under "Your account and data":

- **Leave for now:** they are logged out, get no more reminders, tips or offers, and stand under Churned as "They left". Only logging in brings them back.
- **Delete my account:** it goes 28 days later. They get an email at once, and only "Keep my account" in the dashboard takes it back.

What else counts:

- While an account has its day, nothing is done for it and nothing in it changes. Keeping it brings everything back as it was.
- **On its day it goes for good**, with everything of theirs, as a customer does. That happens between 04:15 and 05:55 UTC, one account every ten minutes, because one deletion needs half of the database calls of a run. What is in the way (a call to come, a file that cannot be removed now) is tried again the next night. From day 31 an owner sees it in Control, Older engine, Needs attention, and gets an alert.
- Nobody whom the team deleted goes without having been told: when the email about it cannot be sent for nine days, the account gets a new day and a new email.
- An owner who does not want to wait opens the account under Deleted and presses "Delete account for good…".
- **An account that gets a service is a customer from then on.** It has no mark and no day any more. When the person had asked to be deleted, the request waits for an owner, as with every customer.
- The privacy page names both buttons and the 28 days, and `server/check-public-legal.mjs` compares its words with the code. Change both together.
- The code is `server/accounts.mjs`. The decision stands in `candidates.standing` (`kept`, `churned`), with when and by whom (`self`: the person). A deletion is a row in `service_deletion_requests` with a day in `goes_on`; one without a day waits for an owner. `server/check-accounts-leave.mjs` plays all of it through with a clock of its own.

## How it works

- Records stay in their own tables. Fifteen tables have three columns more (migration `0073`): `shelf` (empty = in use, `archived` or `deleted`), `shelf_at` and `shelf_by`. So nothing is sent or made twice because a row is missing, and everything comes back exactly as it was.
- **Every list, badge, alert and automation reads `shelf IS NULL`.** Statistics, histories and what a customer sees read `shelf IS NOT 'deleted'`. A search for doubles, an erasure and the nightly clearing read all rows. `server/check-data-shelf.mjs` runs the pages and the timed jobs with records of each sort and fails when one shows what it should not.
- **Accounts have their marks in tables of their own.** A list or a number of the daily work reads `accountShown(id)` (not deleted, not churned). Contacts, and statistics about what happened, read `accountThere(id)` (not deleted). Both stand in `server/accounts.mjs`, and the same check proves them.
- `server/data-kinds.mjs` describes every list: its table, its title, its states, its fields, what hangs on it, what may be changed and why something has to wait. `server/data-page.mjs` does the rest and has the addresses.
- The page: `dist/staff-data.js` (frame, search, address), `staff-data-list.js` (rows, ticks, the acts), `staff-data-one.js` (one record), `staff-data.css`.
- Numbers are counted up to 10,000, a list comes in parts of 50, and no address of the page makes more than 30 database calls.

## A new list, or a new table

1. Add an entry to `DP_KINDS` in `server/data-kinds.mjs`. The comment at its top explains each word.
2. If its records can be archived or deleted, the table needs the three columns and an index in a new migration, and every reader of the table the condition above.
3. Give it a picture in `PICTURES` (`dist/staff-data.js`) and, if there is one, its page in `WHERE` (`dist/staff-data-one.js`).
4. Add a made-up record to `scripts/data-world.mjs`.
5. Run `server/check-data-page.mjs`, `check-data-shelf.mjs` and `check-data-screens.mjs`.
