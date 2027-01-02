# Operations CRM

Operations (https://gradharbour.com/staff) is the team's CRM. Every website form lands in one inbox with spam checks and the channel the person came from. Leads move on a board, calls book themselves with Google Meet, the team shares tasks, and the owner can export everything to Excel. The emails about forms and calls go through Resend, like the log-in codes. The company Gmail can be connected through a small Google Apps Script, the bridge, for Google Meet links and a Google Sheet.

The bridge is optional. Without it everything works, and `crmMailTick` in `server/crm.mjs` sends the emails through Resend on the 5-minute job: form alerts, receipts, booking confirmations and changes, reminders before a call, task emails and WhatsApp hand-offs. They come from `noreply@` the site's domain, and an answer goes to the company mailbox or, for a form alert, to the person who wrote. At most 40 a day go this way, because Resend's free plan sends 100 a day and the log-in codes need it too; emails about a booking always go. An email is tried 5 times and is not sent when it is older than 2 days. With the bridge, the company Gmail sends them, and Meet links, busy times, Gmail reply tracking and the Google Sheet switch on. Check: `node server/check-form-mail.mjs`.

## Views and who sees them

The server checks the role on every request, so a hidden page or button is never the only protection. The first page of the menu is the one that opens first; until somebody arranges it, that is My work.

| View | What it holds | Owner | Admin | Applications | Bookings |
| --- | --- | --- | --- | --- | --- |
| My work | The first page: everything one person has to do, late first, and the shared list of what nobody has. "Bookings" sees website messages, chats and own tasks | Yes | Yes | Own roles, the roles nobody has, own tasks | Yes |
| Overview (its address stays `#today`) | The numbers, a graph of the applications and answers of the last 8 weeks, what belongs to the firm and not to one person ("For the firm"), who is behind, the calls of the next 7 days, alerts and recent activity | Yes | Yes | No | No |
| Pipeline | Applications across customers, with the CV each one used and its score. What a person should do first stands on top | Yes | Yes | No | No |
| Apply queue | Every role to decide, to apply for or to check, with its CV, letter, answers and log-in | Yes | Yes | The roles they have or may take, from Ready to apply on | No |
| Customers | Customer progress with the lead of each customer and LinkedIn links, service access (owners give and remove paid services), the customer’s window (jobs, CVs and scores, employer emails, weekly and monthly reports) | Yes | Yes | No | No |
| Contacts | Everyone GradHarbour knows in segments, companies, imports and the scraper feed | Yes | Yes | No | No |
| Messages | Every website form, the person sheet, reply templates; the support inbox for owners and admins | Yes | Yes | No | Yes |
| Tasks | Task board and list | All tasks | All tasks | Own tasks | Own tasks |
| Growth | Leads pipeline, emails with tips and offers ([EMAIL-MARKETING.md](EMAIL-MARKETING.md)), where leads come from, tracked links, the 30-day funnel | Yes | Yes | No | No |
| Team | Team access (owners only), ApplyJet agents, activity log | Yes | Yes | No | No |
| Database | Everything the site keeps, sorted into lists: find, edit, archive, delete, put back ([DATABASE-PAGE.md](DATABASE-PAGE.md)) | Yes | Yes, without deleting | No | No |
| Settings | Form and booking emails, alerts, AI spend caps, booking hours, templates, social pages, team work, task emails, Google Sheet, old CV files, export | Yes | No | No | No |
| Control | Every customer the applying tool works for: start, pause and set up one or up to 100 at once, its runs, the values for everybody (only owners change these), and the older engine folded as the last row | Yes | Yes | No | Only the older engine |

Only an owner deletes tasks, exports data or changes settings. Admins see every customer's profile, CVs and applications, so Operations asks before granting that role.

### Access

Under Team, Team access, each person has one choice, **Access**: Admin, Applications, Bookings or No access. Choosing saves nothing: a line says what changes, with Save and Cancel. Owners stand first and locked, because they are set in the site settings. When another owner changed the same person meanwhile, nothing is saved and the list shows the newer choice. Less access first asks who gets the open work.

**Applications** is for somebody who only applies (`server/apply-level.mjs`). They work on the roles that were given to them, that they cover for a colleague, that they hold, or that nobody has, while the role is Ready to apply, Needs a person or Waiting on customer. A role of a customer with a lead is theirs only when somebody gives it. With such a role they open its CV, letter, advert and timeline, write a note, and while they hold it the pack, the log-in code and the password of that one job site. They mark it as sent, ask the customer a question or say why a person is needed. They do not decide whether a role is applied for, close no role, record no reply, start no cloud session and change no CV: owners and admins do. They get no list of customers, no customer's window, no messages, contacts, reports or export. Their board has their roles and tasks, a task does not say whose email address it is about, and their bell names a role or a customer only while the role is theirs to open. When this access is taken away or changed to Bookings, the roles they hold are free again at once.

**Where the queue opens:** the Apply queue starts on the first of Needs a person, Ready to apply and Ready to decide that has a role this person can work on now. A link to a role, or a number pressed on another page, still opens its own state.

**What each access opens** under the list is one table, folded: every permission in plain words, and Yes, Some or No for each access. The server makes it from the same list it checks every request with (`ROLE_CAN`, `RIGHT_NAMES` and `accessOpens` in `server/staff.mjs`), so it can not say something else. A new permission needs a plain name there; `check-staff-levels` stops without one.

**See Operations as someone with less access** (owners, a line to open under the same table) opens the pages as Admin, Applications or Bookings sees them. A bar at the bottom says so, with **Back to your own**. The choice belongs to that one browser tab. The server answers with the rights of that access and refuses every change, so nothing is saved, and a line of the bell stays new; opening a customer's CV is still written to the activity log. The work shown is the owner's own, not that of a teammate.

`check-staff-levels` asks for every address with every access, and `check-staff-pages` opens every page as each of them in a real browser.

### The menu

The pages stand at the left, with their names or folded to icons (Collapse menu), or behind a round button. The button with the two arrows under the pages opens **Arrange the menu**, where all of this is chosen too. That choice is kept on each device. Phones have a bar at the foot with the pages used most and **More**, which opens all pages in a sheet. Very low screens have no room at the side, so there it is always the button.

The pages stand in four groups: Today, Customers, Jobs and Company. [LOOK.md](LOOK.md) says where to change them.

- **The button** goes where the thumb is: drag it. It stays at the side where it was let go and at that height, also after a reload. The arrow keys move it too.
- **The order of the pages** is each person's own. Drag a page in the menu with the mouse, or open **Arrange the menu** and drag it there, or press its arrows. Escape puts back what is held. It is kept with the account (`staff_people.menu`, `PUT /api/staff/work/menu`), so it is the same on every device. **Back to the standard order** undoes it. A page that is new stands behind the one it follows in the standard order.
- `check-staff-menu` does all of this in a real browser. `check-staff-scroll` opens every page of the menu on a computer, a low laptop, a tablet and two phones and stops when a page is wider than the screen, a text is cut off, or something that scrolls does not reach its end.

## Messages

Messages lists every website form, newest first: contact messages, written session requests, fit checks, CV checks, intro calls and 1-on-1 sessions. Each one is a short row: the form and the person, its chips, when it came in and one line of what they wrote. A teal edge marks a new one. Click the title (or press Enter on it) to open the answers and the actions under it; it stays open after an action.

- Filters: dates, status (new, replied, closed), form type, spam and a search box. Each screen keeps its own choices on the device.
- Dates: Today, Last 7 days, Last 30 days, This month, All time or Custom dates. Days are Irish days (Europe/Dublin). Messages, the leads board, the channel report and the export use the same filter.
- A message nobody has answered for 2 days shows "Waiting" with the number of days. It turns red at 7 days.
- Open a message to see the person sheet: one timeline for that email address (forms with their status, calls, the lead stage for owners and admins, and tasks), the reply templates, and one-click Gmail, WhatsApp, LinkedIn search and New task.
- Gmail opens a draft in the company mailbox. WhatsApp opens a chat with the template text when the person gave a phone number. Mark the message Replied after sending. With the bridge on, a reply sent from the company Gmail marks the message Replied by itself, usually within 15 minutes.
- A message whose call is still to come cannot be deleted, or the guest would keep a call that nobody could cancel. Choose "Cancel call" under More first, then delete the message. A deleted message can be put back for 30 days, on the Database page.

## Spam, bot and fake-email checks

Every public form runs the same checks before it saves anything (`crmScreen` in `server/crm.mjs`). Names, languages and countries are never part of the check.

Refused straight away, with a message the person can act on. Only a daily count is kept, shown at the top of Messages:

- a misspelled email domain, such as `gmial.com` (the form suggests the right one);
- a throwaway email address;
- a domain that cannot receive email, when `GRADHARBOUR_EMAIL_DNS_CHECK` is `on` (set in `wrangler.jsonc`). The check asks Cloudflare's public DNS for the domain's mail records. If the look-up fails, the form goes through;
- a bot that filled in the hidden field. It sees a normal "sent" message.

Saved with a score. Each sign adds points, and the reasons are shown on the message:

| Sign | Points |
| --- | --- |
| Sent within 2 seconds of opening the form | 5 |
| Sent within 4 seconds, or with no record of opening the form | 2 |
| 3 or more links | 4 |
| 1 or 2 links | 1 |
| A shortened link (bit.ly and similar) | 3 |
| Spam words (SEO, casino, crypto, loans, "dear sir" and similar) | 2 each, at most 6 |
| A link in the name | 3 |
| The same text sent in the last day | 3 |

Under 2 points is clean. 2 to 4 is possible spam: saved, marked for a check, and alerted unless the owner turns that off. 5 or more is spam: saved in the Spam view and never alerted or emailed. A call booking that scores as spam is refused instead, because it would take a real time: the page asks the person to email us, and it counts as a bot. Any message can be marked spam or not spam by hand. When the filter held a message and someone marks it not spam within two days, the person gets the normal receipt, unless it was already answered. The contact and session forms carry a signed opening time, so the time check cannot be faked by the browser.

## Where leads come from

`dist/site-v3.js` keeps the campaign tags (`utm_source`, `utm_medium`, `utm_campaign`), the website that sent the person and the first page they saw, for as long as the browser tab is open. Every form sends them along. Nothing leaves the browser except with a form, and no cookies or third-party analytics are used.

The server sorts each form into a channel: LinkedIn, Facebook, Instagram, YouTube, X, WhatsApp, TikTok, Reddit, search engine, email, paid ads, other website, or direct. A person who comes back by typing the address keeps the channel of their earlier form, as Google Analytics counts it.

Growth > Tracked links builds a link for each social page with the right tags. Put it in a post, a bio or a message. Growth > Where leads come from counts forms by channel for the chosen dates.

## Leads pipeline

Fit check and CV check leads sit on a board: New, Contacted, Call booked, Customer and Closed. Drag a card to change its stage. Every open lead shows its next step. When a guest cancels their only booked call, the lead goes back to Contacted, unless the team already moved it on.

## My work and giving work

The rules are in `docs/OPERATIONS.md`, Team work. On the screen:

- **My work** (`staff-my-work.js`) lists roles, messages, calls, chats, tasks, follow-ups, emails to approve and service work under Within the hour, Late, Today and Later, with the roles of one customer together. The title opens the place where the work is done, the button does the next step. After an answer in the Apply queue, **Next** opens the next role of the own list; a role that was decided, paused, closed or given away in the meantime is passed over.
- **Employer emails not read: (customer)** comes once when a job mailbox was not read to its end for a day while an application waits for an answer. It closes by itself when the mailbox is read again, and the emails that came meanwhile are read then.
- **Read this email: what does it say?** is an employer's email that is not clear (`staff-mail.js`, also in Messages > Job inbox, where the whole email can be read: `docs/JOB-MAILBOX.md`). The box has its sentences, why it needs a person, and one button for each answer: No, Interview, Test, Offer, They need something, Application received, Nothing. The button does what a clear email does by itself. Below it stands what followed, with **This was wrong** to take it back and, for an interview, a form for the day.
- **Give to**, **Due day** and **Give back** (`staff-give.js`) are the same menu everywhere: My work, Apply queue, Messages, Tasks, Customers and the customer's window. Each acts at once and can be undone. A role that waits for a decision is not offered to somebody with Applications. Several lines are ticked first.
- Every screen says who has something: "Anna", or "Anna (lead)" when it comes with the customer. **Mine** in Messages and **Whose** in the Apply queue show one person's work.
- **Lead** on the Customers page, in Control and in a customer's window chooses the teammate responsible for the customer.
- **Board** (`staff-work-board.js`), beside My work for everybody, shows the same work in four columns: To do, Doing, Waiting and Done. Person, Given by, Kind and the time of Done are chosen above it and stay on the device. A task is dragged, or moved with the Status box on its card. Every other card stands where its record stands and says what moves it: a role is Doing while somebody has it open, Waiting while it needs a person or the customer, and Done with a recorded application. Done belongs to who finished it; a role that somebody with Applications has sent stays in their Done, but only owners and admins open it. On a phone one column is shown at a time. A card opens with its facts and its history, and several cards can be ticked and given, dated or moved together.
- **The bell** (`staff-bell.js`), at the top right for everybody, lists what somebody else did that concerns this person: work given, taken or with a new day, a comment on a task they have or gave, work they gave that is done, and a message or an interview of a customer they lead or cover for today. A line opens its record and is read by that. A line names a customer or a role only to who may open it at that moment, so a smaller access or a role given on hides the names in older lines too. Above the lines stand what is late or due today and, for owners, open alerts. Owners and admins write short news for everybody or one person there, see who has read it and can take it back. Nothing of the bell is sent by email.
- **Team** (`staff-team-work.js`), beside My work for owners and admins, has one column for each person and "Without a person" first. A card is a customer with the roles this person has, late ones first. Dragging it or pressing "Move to" asks the same: these roles, or the customer for good. Somebody with more roles than their number for a day has "Share N out". On a phone one column shows, chosen from a list. When a colleague changes something a line says so; the page reads it with Refresh, or by itself at most every five minutes while somebody uses it. Nobody is compared with anybody.
- **Share out** (`staff-share-out.js`) gives many roles, or customers without a lead, to several people. It shows who gets how much before anything is written, and Undo stays for 10 minutes. When something changed since the preview, nothing is written and the new preview is shown. "Share out" is in the Team view and on Customers for the chosen ones without a lead.
- **Days away, who covers, the morning email** (`staff-work-settings.js`): everybody sets their own under "…" on My work. An owner sets those of a colleague, and how many roles a day, under Team, Team access, "Work".
- With the keyboard: up and down move, Enter opens, Space ticks, G opens Give to, Escape closes and then clears the ticks.

## Tasks

Tasks sit on a board (To do, Doing, Waiting, Done) or in a list. Drag a card to change its status.

- Filters: assigned to, due (overdue, today, the next 7 days, this month, no due date, or custom dates) and search.
- The task sheet edits the title, notes, assignee, due date, priority (Low, Normal, High, Urgent), status, a checklist, and the person it is about, and holds the comments. For a customer it also offers their roles; the chosen one is kept as a link in the notes.
- In the list several open tasks can be ticked and given to somebody or moved to another day together.
- Owners and admins manage every task. Bookings teammates see their own tasks, add tasks for themselves and update them. Only an owner deletes, and a deleted task can be put back for 30 days, on the Database page. A task with the email address of a customer on it is about that customer, and without a person of its own it is with their lead (`docs/OPERATIONS.md`, Team work).
- What is due comes in one email each morning. A teammate also gets an email for each task someone gives them when an owner turns that on (Settings > Task emails, off as standard).

## Calls and the private link

Intro calls are booked at https://gradharbour.com/book-call. Signed-in customers book 1-on-1 sessions from their dashboard. Both use the booking hours in Settings and one booking per time slot. `docs/BOOKINGS.md` describes the guest's side.

After booking, the guest gets a private link, `/book-call?manage=<id>.<signature>`, on the confirmation page and in every email. It shows the call and lets them move or cancel it until the call starts. The link is signed with `GRADHARBOUR_CONTACT_KEY`, so nothing secret is stored and the link keeps working after a move.

Each booking gets a confirmation email with the time, the private link and a calendar file, and a reminder 24 hours before calls booked more than 26 hours ahead. A move emails the new time. A cancel, by the guest or by the team, emails the guest a link to book again. With the bridge on, each booking also gets a Google Calendar event with a Meet link (Google invites the guest): the email then holds the Meet link instead of the file, a move updates the event and a cancel removes it. Without the bridge the team sends the call link before the call.

## Settings (owners)

Each panel shows the setting in one line and folds its form away. The server checks every value again.

**Colour** gives Operations a new colour every day: blue on Monday, green, purple, rose gold, golden, silver, and ruby on Sunday. Turn that off, or press one colour to keep it. It is this person's choice on this device ([LOOK.md](LOOK.md)). Teammates and customers have the same choice under **Colour** in the account menu.

Two owners can have Settings open at once. Each save carries the version the page read (`versions` in `GET /api/staff/crm/settings`, `version` in the `PUT`). When someone else saved that setting first, the server answers 409 and changes nothing: the form keeps what was typed and offers Reload, which shows their version with the typed form folded under it. A script that sends no `version` saves without this check. Tasks → Projects works the same way (`updatedAt`).

| Panel | What it sets |
| --- | --- |
| Form and booking emails | Who sends them (Resend, or the company Gmail once the bridge is connected), emails waiting and failed, sent in the last 7 days. With the bridge also its last check-in, Gmail sends left today, Google Calendar and Meet, and busy times |
| New form alerts | On or off, which forms, who gets them (empty means the owners), also alert for possible spam, most alerts in one day (40 by default) |
| AI spend caps | Most WhatsApp AI answers a day (100 by default), 0 to stop them, counted per Irish day (the most cloud runs a day, 50 by default, are set in Control > Defaults); the daily founder digest and Monday report on or off (on by default). Shows today's use and the cloud browser minutes (`APPLYDESK_BROWSER_MINUTES`). `docs/OPERATIONS.md`, Founder digest, spend caps and refund checks |
| Call booking hours | Days, first call starts, last call ends by, call length, break between calls, shortest notice in hours, days offered to book, most new bookings in 24 hours, blocked dates, calendar events with Meet, the 24-hour reminder, hide times when the company calendar is busy |
| Support hours | The days and times the team answers messages, and the reply time customers read, chosen from a list ("within two working days"). Library answers and templates use them as `{support_hours}` and `{reply_time}`. The website pages and customer emails still have their own text for the reply time: change them too |
| Reply templates | Email and WhatsApp templates. A published library entry with the same id is used in its place, and an archived one removes the template (`docs/OPERATIONS.md`, Knowledge library). `{first_name}`, `{name}`, `{email}`, `{booking_link}`, `{fit_check_link}`, `{site}` and the social pages are filled in when a teammate uses one. `{email}` is for email templates only: a WhatsApp chat has no email address, so a WhatsApp template that holds it is refused, here and in the library |
| Company social pages | LinkedIn, Facebook, Instagram, YouTube and X addresses, used for tracked links and templates |
| Task emails and Google Sheet | Email a teammate when someone gives them a task or a chat (off as standard); keep a Google Sheet of every form up to date |
| Applying | A link. The owner of the queue (gets a task when a role needs a person and its customer has no lead; with nobody chosen, the first site owner does), how many customers one run works on at a time (1 to 8) and the runs a day are values of the applying tool, and stand with its other values in Control > Defaults. The two switches Cloud applying and Account access wording are shown there and cannot be changed on a page |
| Old CV files | A button that deletes CV files no customer and no application uses: files left when a delete did not work or an upload did not finish. It asks first, takes up to 25 files a press, and is in the activity log as "CV cleanup run" |
| Export data | One Excel workbook for the chosen dates, with or without spam |

## Email the team (owners)

Team > **Email the team** sends one update to teammates, with a title, first lines, up to 8 points and up to 3 pictures. The right side shows it as it arrives. It comes from `updates@` the site's domain and answers go to the owner who wrote it. **Send me a test** goes to that owner only; **Send** asks once more with every address.

- It goes only to people who have access to Operations at that moment. The company mailbox is not ticked. Never to customers.
- At most 20 a day, tests too, because log-in codes and customer emails use the same Resend account.
- The same email is never sent twice. When Resend refuses it, nobody got it and the page says so.
- Pictures are made smaller in the browser and travel inside the email; they are not kept. The words stay on that device until the email is sent. The activity log keeps who sent which subject to whom.

Code: `server/team-email.mjs`, `dist/staff-team-email.js`. It needs `GRADHARBOUR_RESEND_KEY` ([HOSTING.md](HOSTING.md)). Check: `node server/check-team-email.mjs`.

## Exports and the Google Sheet

The export has one sheet per form type (contact messages, session requests, fit checks, CV checks, intro calls, 1-on-1 sessions), and one each for tasks, applications, service deliverables, people and companies, with labelled columns and Irish dates. The Applications sheet has, for each application, the customer, company, role, status, the CV used, its score and score type (ATS Hound out of 100, or the share of the advert's requirements found), the missing keywords, whether a cover letter went with it, the evidence link, the follow-up date and the job link. The Service deliverables sheet has each service's status, the score before and after (such as the LinkedIn profile out of 100), the note, the file link and who updated it. The browser builds the Excel file; the server only sends the rows.

The browser asks for one sheet at a time, in parts of 500 rows (`GET /api/staff/crm/export?sheet=People`, then `&after=<next>&log=<log>` until `next` is null), because all sheets in one answer took more processing time than the Workers Free plan allows. A CSV loads only its own sheet. Every export is one line in the activity log with its row count, dates and sheets, however many parts it took. Without `sheet` the route still answers with everything at once.

When the owner turns the Google Sheet on, the bridge writes the same sheets (applications and deliverables included), for the last 365 days and without spam, once an hour. It makes a spreadsheet called "GradHarbour CRM" in the company Google Drive. The synced tabs are rewritten each hour, so do not type in them; add your own tabs instead. To use an existing spreadsheet, put its ID in the Script property `SHEET_ID`.

## Connect the company Gmail

Do this once, after the release with migration `0022_operations_crm` is live. Work signed in as gradharbour@gmail.com, and keep the key out of chat, email and the repository.

1. Make the key on your own computer. This prints 40 random characters:
   `node -e "console.log(require('crypto').randomBytes(30).toString('base64url'))"`
2. Open https://script.google.com/ and choose New project. Name it GradHarbour bridge. Use a new project: the older booking-mail script has names that would clash.
3. Open Project Settings (the gear). Tick "Show appsscript.json manifest file in editor" and set the time zone to Dublin. In `appsscript.json` it reads `"timeZone": "Europe/Dublin"`.
4. Replace everything in `Code.gs` with `docs/crm-bridge.gs` and save.
5. Next to Services, choose the plus sign, add Google Calendar API and keep the identifier `Calendar`. Without it the bridge still sends emails, but calls get no Meet link and busy times are not read.
6. In Project Settings, under Script properties, add `BRIDGE_KEY` with the key from step 1.
7. Give the website the same key: `npx wrangler secret put GRADHARBOUR_BRIDGE_KEY`, then paste it.
8. Back in the editor, choose `startBridge` in the function menu and select Run. Approve the access Google asks for while signed in as GradHarbour. Google may say it has not verified the app: it is your own script, so choose Advanced and continue. `startBridge` checks the account and the key, does one run, and starts a trigger every 5 minutes.
9. In Operations > Settings, the bridge shows Connected with a recent last check-in. Book one call at /book-call with an inbox you control, check the confirmation, the Meet link and the calendar event, then cancel it with the private link.

From step 7, website forms stop adding rows to the older `booking_mail` queue. Leave the old booking-mail trigger on for a day so anything queued before the switch still goes out. Then delete its `deliverBookingMail` trigger under Triggers, unless the application-service pilot still uses it (`docs/APPLICATION-SERVICE.md`).

What the bridge does on each run:

- Claims up to 6 emails and 4 calendar jobs. Each job has a 10-minute lease, and an email is sent at most once even if a run is cut short. A job that fails 5 times stops, and Settings counts it under failed this week.
- Sends booking emails, form alerts and task emails from the company Gmail with the label `gh-automated`, then customers' weekly and monthly reports and service emails when no other sender is set up ("Customers: weekly and monthly reports" below), within the same 6 emails a run. While customer emails wait, up to 2 of the 6 places are kept for them, so team email never holds them back (QA 17 Dec 2026). A booking email waits up to 15 minutes for its calendar event, so it can carry the Meet link.
- Every 15 minutes, sends the company calendar's busy times for the next 60 days. Booking hides those times when "Hide times when the company calendar is busy" is on.
- Every 15 minutes (from script version 2), looks in Sent mail for the team's replies to people with open website messages from the last 14 days, and marks those messages Replied. Its own automatic emails never count. One look covers 25 people: the 15 with the newest messages every time, and 10 of the others in turn, so with many open messages an older one can take a few looks.
- Once an hour, updates the Google Sheet when it is on, and clears old entries from Script properties.

To stop it, run `stopBridge`. The website keeps the jobs: emails wait up to 2 days, then count as failed in Settings. To run without the calendar, set the Script property `CALENDAR` to `off`. To change the key, set the new value in both places, then run `startBridge` again. Apps Script > Executions shows each run and any error; the key is never logged.

A free Google account may run a project's triggers about 90 minutes a day. When that runs out, Google stops the trigger until the next day and every email waits. Script version 2 keeps runs short. The website raises an alert (Operations > Overview) when the bridge has not asked for work for an hour, when its script is older than version 2, and when a customer email has waited over 6 hours. After changing `docs/crm-bridge.gs`, paste it into the Apps Script project again (step 4) and save; the trigger keeps running.

Gmail limits how many emails a free account sends a day. The bridge reports what is left and Settings shows it. The website keeps 5 sends spare, and when fewer than 15 are left it drops form alerts, task emails and the team's morning emails so booking emails still go out.

## Data and checks

- Migration `0022_operations_crm` adds `crm_settings`, `crm_daily_counts`, `crm_jobs`, `staff_projects`, `staff_tasks` and `staff_task_comments`; spam, source and Gmail thread columns on `public_enquiries`; and phone, Meet link, calendar event, cancel and move columns on `intro_calls`. It only adds tables, columns and indexes. `staff_projects` and `staff_tasks.project_id` have not been used since projects left Tasks (30 December 2026); the table stays.
- Secrets: `GRADHARBOUR_BRIDGE_KEY` (32 or more characters) turns the bridge on. `GRADHARBOUR_CONTACT_KEY` signs the private links and form times.
- Code: `server/crm.mjs` (settings, checks, channels, alerts, the person sheet, bridge routes), `server/crm-booking.mjs` (hours, busy times, the private link), `server/crm-tasks.mjs`, `server/crm-export.mjs`; screens in `dist/staff-crm*.js`, `dist/staff-tasks.js`, `dist/staff-settings.js` and `dist/staff-export.js`.
- `node server/check-crm.mjs` tests the checks, roles, settings, bridge routes, bookings, tasks and exports. `node server/check-staff-settings.mjs` uses the Settings screen itself (without a browser) against the real server.

## Applications: CV used and score

**The order and the filters of the Pipeline.** "Do first" is the order it opens with: an interview within three days or an offer to answer, then a follow-up day that has come, then an employer's answer that nobody recorded yet ("Answer to read"), then the newest change. A row that you change keeps its place until the list is read again. Sort has six other orders. "Filters" holds the rarer ones: answer, days without an answer, CV score and lead. The order and every filter stand in the address, so a link shows a colleague the same list.

**The small "?"** beside a heading says in at most 40 words what one does there. All texts stand in `dist/staff-help.js`. It is inside its heading, so everybody sees it only on the pages they may open. When a screen changes, change its text in the same commit: `check-help.mjs` fails when a text is too long, is used nowhere, or names a button that is gone.

**Graphs** (`staff-charts.js`) are drawn in one way everywhere: Overview (applications and answers by week), Team (open and finished work of each person), the customer's window and the page Customers (weeks, places, kinds of job, from found to offer) and the founder report (activity by day, and answers by where the job was found). A whole column or row is one button and opens the list it counts, and the number of that list is the same. "Answered" is a part of "Sent", so it is the full blue foot of a soft blue bar; only things that hold nothing of each other (open and finished work) stand as two bars. The words of the legend open their own list over the whole graph. The mouse and the keyboard see a small card with the numbers of a bar, a finger opens the list at once. The bars of the activity by day open nothing, because no page has a list by the day something was written down. The round button in the head shows the numbers as a table, where each number of each part opens its own list. The sentence under the title is made from the numbers. One row or one week is a graph too; only without any number there is a sentence and no graph. The last seven days on the card Today are drawn by the same file.

The Pipeline has a **CV** column with the score of the tailored CV; it opens the file. Hover or focus it to see the file name, what the score means, the missing keywords and the cover-letter state; search also matches the CV file name. The CSV adds the team note, CV used, CV score, Score type, Missing keywords, Cover letter, Evidence link and Job link.

A score is one of two kinds, and its label names the scorer: **ATS Hound** gives a CV that ApplyJet tailors points out of 100; **Requirements** is the share of the advert's listed requirements found in the CV, for CVs the application engine writes. An ATS Hound score is judged by the customer's own goal and lowest score (Control), on every screen. Older CVs without a kind count as ATS Hound, except the engine's, which count as Requirements. The two kinds are never averaged together.

One colour rule, in `dist/staff-scores.js`, for every screen that imports it: the goal or more is **Good** (green), from the lowest score up to the goal is **Below the goal** (amber), less is **Not accepted** (red). ATS Hound: the goal is 90, and the server refuses a CV under 85, when it is made, approved and sent (`AGENT_ATS_FLOOR` in `server/agents.mjs`; an owner may give one customer a lower one, [APPLYJET-APP.md](APPLYJET-APP.md#the-lowest-score); `ATS_LOWEST` in `applyjet/tools/gradharbour.py` and `resume.limits.aim` in `applyjet/gradharbour/rules/CV-RULES.md`). Requirements: 80 and 65, and nothing is refused, so less is called **Low**. `check-cv-checker` proves that page, server and ApplyJet hold the same numbers.

Open a customer (a name on any screen) and go to **Pipeline**: a role opens to its CV (view, open, download), the score with the skills, abilities and other keywords found, the missing keywords, the fit with the customer's wishes and its flags, where it stands in the Apply queue, the cover letter (its text, and Word and PDF files of it), the evidence link, when and why it closed, the job advert, its steps and the employer's emails. Services shows the score before and after a deliverable. Customers never see a score, the missing keywords, the fit, a team note or why a job closed. Migration `0023_apply_desk_detail` adds these columns and the `agent_records_extra` ledger; docs/AGENT-LINK.md has the agent side.

## Customers: LinkedIn and employer emails

The Customers page opens with the **Dashboard** of all customers (docs/OPERATIONS.md, The dashboards of the customers). **Cards** and **Table** start with six totals (a press shows the customers behind one) and one line to search, choose, filter and sort: the status, the paid services in a drop-down, this week against the goal, roles to decide, applied, interviews and offers, the average CV score, and what needs doing. A search also finds accounts outside the 200 the page lists. **Jobs applied** and **Dashboard ↗** (the customer's own page, read only) are one press away, and a name opens the customer's window.

**The customer's window** is the same on every screen: every name in Operations opens it over the page, and Escape goes back to where you were. Its address can be sent to a teammate: `/staff#customers?customer=<id or email>&tab=<tab>&job=<role or application>`. The tabs:

- **Overview:** the customer's dashboard (numbers, Today with start, pause and Run now, reminders, the newest applications and replies, graphs), then the lead, what waits for the team, how the applying stands with Settings, which opens the sheet of Control, contact, the CVs in numbers, the team's tasks, and what they sent before they had an account.
- **Pipeline** (Jobs applied until 26 December 2026): every role as a list or as a board, opening on what was applied for. The team changes an application, records a sent one, puts another CV on a role, writes down an employer's email and adds a job, or with **Add several** a list of applications from before (below). **Edit** under a CV opens its words line by line: a changed CV counts only when every check of facts and score passes, and the older version stays. A role at the interview has an **Interview page**: **Prepare the interview** asks for a draft, a teammate corrects it, and the customer reads it in that application only after **Show it to the customer**.
- **Details:** the customer's own form, filled in by the team, their CV, the facts a CV may use, and applications on, paused or stopped.
- **Services:** paid services with their dates, and the work on each.
- **CVs:** their own CVs and every tailored one with its score and missing keywords.
- **Emails & reports:** the reports they got, every email we sent, employer emails, support messages and calls.
- **Account:** the job accounts (docs/APPLYDESK-CLOUD.md), how they log in, and everything recorded about them.

Owners and admins open it; the server checks the role on every request. Two parts in it are described here:

- **LinkedIn.** The saved profile link and who added it: the customer, the team, ApplyJet (with the LinkedIn deliverable) or the application form. Owners and admins add or change it; an empty link removes it. Only `linkedin.com/in/<name>` links are kept, cleaned to `https://www.linkedin.com/in/<name>`. Customers see and change the same link under Details. The application form holds this link too, whether the customer or the team fills it in: a link changed there is saved here, and a form that was open while someone saved a newer link does not put the old one back.
- **Employer emails** under each job: the kind (application received, assessment, interview invitation, offer, not progressing, update), the sender, the subject and the date, and whether ApplyJet read it in their job-search mailbox or the team added it. "Add an employer email" records one by hand. Only owners delete one, after a question. **This was wrong** at an email that the mailbox reader sorted puts the role back where it was. **Read the whole emails** opens them in the job inbox. The customer sees the newest under the job in Applications and every one in its history. A change of stage is still a status.

**Applications from before, as a list.** Pipeline > **Add several** takes at most 200 rows, pasted from Excel or as a CSV file: company, job title, link, day sent, state. The columns are found by their names or by what stands in them, and can be chosen. A day is read with the day first (5/1/2026 is 5 January), and an empty state means sent. First it shows what will be added, what is there already (the same employer and job title, or the same link) and what is refused and why. One press then saves, and pressing twice or uploading the list again adds nothing twice. The customer sees such a row as any application that was sent. Its times, also the one of an interview or an offer, are the day it was sent, so it counts in that week and not in this one. Nobody decides on it, it is in no queue, it has no follow-up day, and no email, task or order comes of it. The log has one line for the list. `POST /api/staff/matches/list` (`server/role-lists.mjs`, `dist/staff-customer-list.js`), for owners and admins.

**The search (Ctrl K)** also finds roles, by employer or job title, and employers with how many roles they have. A role opens in the customer's window, and an employer shows its roles in the search. Accounts of the team and accounts that are being deleted are left out. `GET /api/staff/search` (`server/role-lists.mjs`), for owners and admins; `check-last-features.mjs` tests both.

## Customers: weekly and monthly reports

Every weekly and every monthly report we make for a customer is in their dashboard at once (the Reports tab) and is emailed to them too (Deepak, 23 Dec 2026). `server/customer-reports.mjs` is the one place for who gets a report, what it says, the list, the page and "send now", so the email, the list, the page and the numbers on the dashboard are counted by one rule.

| | Weekly | Monthly |
| --- | --- | --- |
| About | The week that just ended, Monday to Sunday, Irish time | The month that just ended |
| Made | Monday at 08:00 UTC (`customerScheduled`); the hourly run carries on until everybody has one | From 09:00 UTC on the 1st, by the hourly run (`customerMonthlyDue`); a day that was missed is made up for until the 14th |
| Page | `/api/report/weekly?week=<any day in it>` | `/api/report/monthly?month=YYYY-MM`, also week by week |

- **Who gets one.** Everybody whose Application Support is on, also when nothing was sent. A paused customer, or one with no service on record, gets one when something was sent in that week or month. Nobody gets one after they stopped the service, after their paid service ended, once they asked for their account to be deleted, or about a time before they joined.
- **What it says.** Applications sent, employer replies, interviews and offers (a month next to the month before), each application, each answer from an employer, what we finished, and what happens next. On the page each application, each answer and each interview to come opens that application in the dashboard; in the email the answers and the interviews do. An automatic "we received your application" is not a reply; a refusal is one. A message of the kind Interview or Offer counts as that step, also when nobody changed the status of the application; the customer's page, the Customers list, Today, Reporting, Workflow and the refund check count the same way (`firstReachSql`, `server/customer-services.mjs`). An email lists up to 50 applications and says how many more the dashboard has.
- **The Reports tab.** This week and this month so far, then every report, newest first. The numbers in the list are the ones that were sent. The page counts again, so an application somebody wrote down late is in it. A logged-out customer who opens a link from the email goes to the log-in and then to the tab.
- **In Operations.** The customer's window, Emails & reports: the same list, with why an email has not gone out, and "Email the weekly report now" and "Email the monthly report now". A month's report goes once; a weekly report that went in the last 6 days is not sent again. A customer who gets none has the reason there instead of a button.
- **One run makes 20 reports** (`REPORT_RUN`), because the Free plan gives a run 10 ms of processor time. The next hourly run makes the next 20. A run that has more to do ends with `WeeklyNotFinished` or `MonthlyNotFinished`, which is no fault and opens no alert.

Replies go to the public address. The sender is the first one set up of:

1. the application-service gateway (`docs/APPLICATION-SERVICE.md`);
2. Cloudflare Email Sending: a `send_email` binding named `MAIL` in `wrangler.jsonc` and the plain setting `GRADHARBOUR_MAIL_FROM` (an address on an onboarded domain, such as updates@gradharbour.com). On the Workers Free plan Cloudflare sends only to verified addresses in the account, so customers need the Workers Paid plan;
3. the company Gmail through the bridge, free, from gradharbour@gmail.com. The bridge picks updates up on its next run, after the team's own emails, and never sends one twice.

With no sender, reports wait in the queue for up to 8 days and go out once one is added. A failed send is tried again, five tries in all, and the customer's window shows why it has not gone out. An email that can no longer go is closed, not left queued (QA 17 Dec 2026): a welcome or set-up reminder after 2 days, any other customer email (report, service email) after 8 days, and a set-up reminder once the customer has a CV. The 5-minute tick marks each one "Not sent" with its reason, shown in the customer's file under Emails, logs it ("Email closed unsent"), and gives the first owner one task, "Customer emails were not sent in time", while late ones appear. A service email is not kept longer than 8 days: by then the dashboard has shown the change for a week, and a late "your service ended" email confuses more than it helps.

Migration `0024_customer_links_updates` adds `candidate_links`, `application_updates` and the bridge's columns on `service_mail`. Code: `server/customer-links.mjs`, with screens in `dist/staff-customer-jobs.js`, `dist/staff-customer-kit.js` and `dist/customer-details.js`. `node server/check-customer-tracking.mjs` tests the links, employer emails, the weekly email with each sender and the Monday run, and `node server/check-customer-reports.mjs` everything about the reports; docs/AGENT-LINK.md has the agent side.

## Customers: paid services

Owners give each customer access to the services they paid for, with the purchase date and the expiry date. Customers see the same dates on their Overview, under Your services. Dates are Irish days, and access runs to the end of the expiry date.

- **The customer's window, Services.** Each purchase with its dates, the days left and its status: Active, Ending soon (14 days or less), Expired or Removed. It also shows the team note and who gave, changed or removed it. Owners use **Give a service** (one or more services at once, the purchase date, and the last day or 1 month, 3 months, 6 months or 1 year, with an optional team note), **Change dates** (**Renew or change dates** once it has ended) and **Take away**, which asks first. Admins see the list without the buttons.
- **Rules.** A customer has one live purchase of each service: a second is refused until the first ends or is removed, so a renewal changes the dates. A past purchase that has already ended can be recorded at any time. The purchase date cannot be after today, and access runs for up to 3 years. Removing access keeps the record, with who removed it and when, and the customer sees it as ended that day. Every give, change and removal is in the activity log.
- **Services we no longer offer.** They say so in the customer's Services. **Move to today's services** (owners) ends them and gives what has their place, ticked already from `becomes` in `server/services.mjs`; more can be ticked. The new ones run at least to the day the old ones would have ended, nothing is made shorter, and the old ones stay on record under Ended. No email goes out (`POST /api/staff/candidates/:id/services/move`).
- **Emails to the customer.** The customer gets one email when a service is given (from today or earlier, still running), renewed, has its dates changed, is ended by a date change or removed, and when it expires (a daily run at 07:00 UTC; services that ended in the last two days and were not given again). They also get one when they turn their own application service on, pause it or stop it. The paused or stopped email waits 10 minutes and goes on the 5-minute tick; switching back on within that time drops it and sends no "on" email either, so a quick off and on sends nothing (QA 17 Dec 2026, the same rule as the ApplyJet pause). A change the team makes for the customer is emailed at once and drops a customer email that has not gone yet. A note-only change, a past purchase recorded after it ended and a first save while paused send nothing. The team note is never in an email. Emails use the weekly update's sender (below) and its queue, are sent at once when a sender is set up, are told once even when a date change and the daily run both see the end, and never block the change itself: a failure stays queued and is tried again. Each sent email is in the activity log ("Service email sent", "Application service email sent"). Code: `server/service-access.mjs`; `node server/check-service-emails.mjs` tests it.
- **Customer set-up by the team.** When a lead becomes a customer on a call and asks us to do it for them, an owner or admin presses **New customer** on the Customers page (email, name, how they asked, note). This creates their account by email, or opens the one that already exists, and marks their CRM lead Customer. The customer gets an "account is ready" email with the day and how they gave us the details, a link to log in and a way to say no. The window then opens on **Details**, the customer's own form: the team fills it in part by part, uploads their CV, and pauses, stops or starts applications. Applications start by themselves with the last needed answer; there is nothing to tick for the customer (23 Dec 2026). There is one record, not a copy: when the customer signs in with that email they see the same form, CV and setting, and an edit on either side shows on the other (a stale save is refused, never overwritten). Every step is recorded with how the customer asked (WhatsApp call, WhatsApp message, phone call, email or in person), the date and the staff member, and shows in the set-up history and the activity log. The customer's Details say when the live setting was set by the team. Each on, pause or stop emails the customer. A customer who asked for deletion cannot be changed. Paid services stay owner-only. Code: `server/customer-setup.mjs`, `staffDetails` in `server/customer-dashboard.mjs` and `dist/staff-customer-setup.js`; `node server/check-customer-setup.mjs` and `node server/check-customer-window.mjs` test it.
- **Customers page, Paid services of every customer.** A folded list: Active (the soonest to end first), Ending in 30 days, Expired, Removed and All, each with a count. A name opens the customer's window on Services. Each card and table row has the customer's live services in a drop-down, and Today lists services ending within 7 days.
- **The name the team typed.** Until the customer saves their own profile, lists, tasks and emails call them by the name in the set-up form. `CUSTOMER_NAME` in `server/customer-services.mjs` reads it: the profile name, else the application form, else its draft. That name is never written into the customer's own profile.
- **What the customer sees.** Overview, Your services: each active service with its first and last day, the days left and a bar, and the work on their CV, LinkedIn profile, cover letter or mock interview once it is begun or a service includes it. In the last 14 days of a service the Overview says so and links to Support. Past services are folded underneath. Customers never see the team note or who gave the access.
- **One application.** A line under Jobs opens a sheet with its own address, `/dashboard#applications?job=<id>`: where it stands, one sentence about what happens next, the interview with a calendar entry, the papers we sent, one history with the messages of the employer, a question to our team and, before we applied, "Stop this application". Every email and report about an application links to that address (`customerRolePlace`, `server/job-updates.mjs`), and the log-in keeps it. A question to our team or a 1-on-1 can name the role: its first line is then "About <role> at <company>", and a support message also keeps the role in `support_messages.match_id`.

Migration `0025_service_access` adds `customer_services`. Which services there are: `server/services.mjs`. Code: `server/service-access.mjs`, with screens in `dist/staff-access.js`, `dist/staff-customer-services.js` and `dist/customer-home.js`. `node server/check-service-access.mjs` tests the roles, the rules, the lists and the activity log.

## Contacts

Contacts is the database of everyone GradHarbour knows: graduates, customers, employer contacts and partners. It keeps one record per email address, so nobody appears twice, and puts each person in exactly one segment. Owners and admins use it; only owners erase people or remove companies.

- **Segments.** Customers (at least one live paid service), Past customers (every paid service has ended or been removed), Employers and partners, Prospects, Leads and Other, checked in that order. Customers and past customers come only from the paid services an owner gives in the customer's window, so nobody can be typed into those two. Each segment shows its count, and one with nobody in it is hidden; Everyone shows all of them.
- **Where people come from.** Website forms (fit checks, CV checks, contact messages, intro calls and 1-on-1 sessions) and new customer accounts arrive on their own each time the list opens, at most every 20 seconds. A new email becomes a person; a known person gets blank fields filled, their stage moved forward (never back) and their latest source. A stage or consent set by hand stays until the person sends a new form. Spam messages are left out. The team can also add people by hand, import a CSV (**Imports**, beside **Add person**) or connect the scraper feed.
- **People.** Search (like every search box in Operations, it finds a name with or without its marks, small or in capitals: Ömer, omer or ÖMER), filter by owner, stage, source and tag, and sort by latest activity, name or newest. **Needs review** lists people from forms, imports and the feed who share a phone number, or a full name and company, with someone already in Contacts. **Do not contact** lists people the team must not email or call. **Save this view** keeps the current filters as a list the whole team sees. Tick people to change many at once: owner, stage, type, lead status, tags or do not contact.
- **A person.** The sheet holds the details (each form box has a label only), the person's paid services, a timeline with every form, call, email, note, stage change and edit, and buttons for Gmail, WhatsApp and LinkedIn. **Log a note, call or email** adds to the timeline; only the writer or the primary owner removes an entry. Two people editing at once cannot overwrite each other: the second save is refused and the sheet reloads.
- **Duplicates and merging.** The sheet suggests people with the same phone number, full name or LinkedIn page, or finds one by email. A merge keeps the open record, fills its blank fields from the other, and moves the other's timeline across. The other email keeps pointing to the kept person, and a search for it finds them.
- **Companies.** A company groups its people, with type, industry, size, city and owner.
- **Consent.** Each person carries a marketing consent: none, agreed to marketing emails (with where they agreed), customer (service emails only) or legitimate interest (business contacts). Feed people start with no consent. An import starts with none unless the team picks one; pick it only when you can show where they agreed. Taking an opt-in away also clears the marketing tick on their fit checks.
- **Erase.** An owner can erase a person who asks to be forgotten. Their record, timeline, log-in, website forms, WhatsApp chat, email drafts, queued emails and the emails they sent to support go, also what came from an address the team merged into them (the question names it, so a wrong merge can be seen). Their email is taken out of every task, note and deal, and their name out of those about them. A one-way hash of their email is kept, so an import or the feed never brings them back. An entry in Hiring contacts goes too, and only its address stays, on the do-not-contact list there. The inbox of a company (jobs@...) stays, without a name. A call that is still to come is cancelled first. What may be somebody else's stays, and the answer says so: a WhatsApp chat when somebody else gave the same number, what came from an address that somebody who stays uses too, a saved list with their name or address in it, and their name in a text that is not about them. It also says when a call with them may still stand in the team's Google Calendar, and when only one name of theirs is known, which stays in texts that are not about them. Of somebody who sent STOP on WhatsApp the bare number stays, so that no message ever goes there again. A customer has no such button: their record goes with the account ([Deleting a customer](OPERATIONS.md)).
- **Export.** The Excel and Google Sheet exports add People and Companies sheets.

### Importing a CSV

Imports, **Import a CSV**: a file of up to 5 MB and 5,000 people, with a header row and one person per row. Contacts guesses which column is which (email, names, phone, job title, company, domain, website, LinkedIn, city, tags and email status) and shows the first five rows before anything is saved. Choose the type, the stage, where the list came from and the marketing consent. Rows are sent in parts of 500.

Known emails only get their blank fields filled: nothing the team typed is overwritten. Rows without a valid email, and erased people, are left out and listed. A phone number that cannot be used is left out and listed; the person is still added. **Past imports** shows each import with its counts. **Undo** removes the people and companies it added, except people the team has since worked on or who came back through the website.

### Connecting the scraper feed

A GradHarbour scraper can send prospects straight to Contacts.

1. Make a random key of 32 or more characters and store it as the Worker secret `GRADHARBOUR_FEED_KEY` (`npx wrangler secret put GRADHARBOUR_FEED_KEY`). Without it the feed is off and its address answers 404.
2. The scraper sends `POST https://gradharbour.com/api/feed/people` with the header `Authorization: Bearer <the key>` and a JSON body: `{ "source": "Where the list came from", "kind": "employer", "people": [ { "email": "…", "firstName": "…", "lastName": "…", "jobTitle": "…", "company": "…", "domain": "…", "linkedinUrl": "…", "city": "…", "tags": ["…"], "emailStatus": "valid" } ] }`. Only `email` is required. `kind` is `graduate`, `employer` (the default), `partner` or `other`.
3. Each call takes 1 to 200 people and answers with the import's id and how many were added, filled in or left out. Feed people join as prospects with no marketing consent.

Every call appears in Past imports as Scraper feed and can be undone like a CSV. Imports shows whether the feed is connected. To turn it off, delete the secret.

### Data and checks

Migration `0029_crm_records` adds `crm_people`, `crm_companies`, `crm_deals`, `crm_activities`, `crm_lists`, `crm_imports` and `crm_suppressions`. It only adds tables and indexes. `crm_deals` has not been used since deals left Contacts (30 December 2026); the table stays. Code: `server/crm-records.mjs`, with the screen in `dist/staff-contacts.js`. `node server/check-crm-records.mjs` tests the segments, form and account sync, imports and undo, the feed, merging, erasing, roles and the export.
