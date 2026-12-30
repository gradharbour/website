# The Database page

Operations > Company > Database, for owners and admins. It shows everything the site keeps about people and their work, sorted into lists, to find it, change it, put it away and delete it. Ordered by a founder on 30 December 2026.

## What is on it

| Group | Lists |
| --- | --- |
| People | Customers, Accounts without a service, Leads, Contacts, Companies, HR contacts, Calls, Early sign-ups |
| Messages | Website messages, Customers' messages, Support emails, WhatsApp chats, Inbox replies |
| Emails | Emails we approve, Emails to customers, HR emails, Automatic emails |
| Jobs | Jobs found, Roles for customers, Applications, Employer updates |
| Files | Customers' own CVs, CVs we wrote |
| Team | Tasks, Activity log |

- **Customer or account:** who has a service, or had one, is a customer. Who signed up and never had one is under "Accounts without a service": new, over a month, over 6 months.
- **Search all data** goes through every list. Inside a list it looks through that list only. Accents and capital letters do not matter.
- **In use, Archived, Deleted, All** choose which records a list shows. The small buttons below choose a state, such as New or Closed.
- **A record** opens at the side: its facts, its text, the messages under it, and what hangs on it. "Everything about ..." lists all we have about that person, by their account, every address and every phone number we know of them. "Open in ..." leads to the page where the work with it is done.
- A customer's window (Account tab) and a person in Contacts have a button "All data" that leads here.
- What is on screen stands in the address, so Back, Forward and a link do what one expects.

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
- **An account goes with everything of theirs**: CVs, roles, applications, messages, emails. Owners only, the address of the account is typed, and a service that still runs is taken away first. This is the same deletion as for a request of a customer (OPERATIONS.md, "Deleting a customer"), and it cannot be undone.

## How it works

- Records stay in their own tables. Fifteen tables have three columns more (migration `0073`): `shelf` (empty = in use, `archived` or `deleted`), `shelf_at` and `shelf_by`. So nothing is sent or made twice because a row is missing, and everything comes back exactly as it was.
- **Every list, badge, alert and automation reads `shelf IS NULL`.** Statistics, histories and what a customer sees read `shelf IS NOT 'deleted'`. A search for doubles, an erasure and the nightly clearing read all rows. `server/check-data-shelf.mjs` runs the pages and the timed jobs with records of each sort and fails when one shows what it should not.
- `server/data-kinds.mjs` describes every list: its table, its title, its states, its fields, what hangs on it, what may be changed and why something has to wait. `server/data-page.mjs` does the rest and has the addresses.
- The page: `dist/staff-data.js` (frame, search, address), `staff-data-list.js` (rows, ticks, the acts), `staff-data-one.js` (one record), `staff-data.css`.
- Numbers are counted up to 10,000, a list comes in parts of 50, and no address of the page makes more than 30 database calls.

## A new list, or a new table

1. Add an entry to `DP_KINDS` in `server/data-kinds.mjs`. The comment at its top explains each word.
2. If its records can be archived or deleted, the table needs the three columns and an index in a new migration, and every reader of the table the condition above.
3. Give it a picture in `PICTURES` (`dist/staff-data.js`) and, if there is one, its page in `WHERE` (`dist/staff-data-one.js`).
4. Add a made-up record to `scripts/data-world.mjs`.
5. Run `server/check-data-page.mjs`, `check-data-shelf.mjs` and `check-data-screens.mjs`.
