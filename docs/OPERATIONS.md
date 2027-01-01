# GradHarbour operating plan

## Current deployment

GradHarbour’s public website links to a private dashboard for each signed-in customer. Use fictional profiles and test PDFs in local QA. The primary owner can manage candidate records and record confirmed applications in Operations. Customers see those records in their own accounts. Staff submit applications and communicate with employers through approved external channels.

Operations is also the team’s CRM: every website form with spam checks and its channel, the leads board, calls, tasks, form alerts, and an Excel export. `docs/CRM.md` explains it and how to connect the company Gmail. `docs/BOOKINGS.md` covers bookings and replies.

Owners sign in with an address listed in the private GRADHARBOUR_OWNER_EMAIL setting: one email, or several separated by commas (for example `gradharbour@gmail.com,shebanideepak@gmail.com`). Every listed owner has the same full access. In Operations, open Team, then Team access, to give a teammate the access Admin, Applications or Bookings by individual email, or to take it away. The request that removes it can also give their open work to somebody else (Team work, below). Booking staff read website messages, update their status and work on their own tasks. Somebody with Applications works on the Apply queue and their own tasks. `docs/CRM.md` lists what each access opens. The primary owner controls account access, candidate records, CV downloads, permanent booking deletion, and the activity log. Existing addresses in HIREBRIDGE_STAFF_EMAILS receive booking access unless explicitly removed in Operations. Addresses in the private GRADHARBOUR_RETIRED_OPERATOR_EMAILS setting are excluded from Operations and pilot enrolment, including legacy staff grants. Site hosting ownership is controlled separately by the hosting account. The company Gmail and the primary owner sign-in serve separate purposes.

## Responsibilities

| Function | Inputs and work | Output and handoff |
| --- | --- | --- |
| Candidate onboarding and HR coordination | The customer uploads the CV, confirms their facts, sets preferences and grants permission | The portal saves a confirmed profile. Ask the customer to supply missing facts or declarations. |
| Job sourcing and matching | The worker checks active profiles and permitted feeds | The shared application record holds suitable open matches, duplicates and the reason a listing was skipped. |
| CV and LinkedIn support | Use the confirmed profile and the vacancy criteria | Store the exact CV and cover letter on the application record. Give the customer LinkedIn copy and editing steps. |
| Submission and replies | The worker verifies live vacancy status, that the service is on, recipient and prior receipts | Record the submission or pending receipt. Track outcomes and surface uncertain cases for review. |
| Customer service | Read portal records to answer routine requests and maintain the support conversation | Escalate complaints, refund requests or sensitive decisions with context and a suggested reply. |
| Development and QA | Build on the team’s source repository. Use controlled staging, test accounts and synthetic CVs. | Save the tested commit, as well as comparison and rollback evidence. The owner approves public rollout and real submissions. |
| Operations | Review the shared queue, interview response deadlines, overdue notices and recurring failures | Founders handle permissions, exceptions and decisions. They approve costs and handle legal and financial work. |

Use an approved AI environment for any customer data. Never paste CVs into unapproved tools or grant a shared agent access to every candidate mailbox.

## Candidate workflow

1. Candidate provides an account profile, preferred roles, locations, skills and a CV.
2. Check each proposed role against the candidate’s preferences and the employer’s stated criteria. Ask the candidate to clarify uncertain work permission, credentials or experience. Do not infer or invent answers.
3. Add a shortlist entry with the original advert and a short explanation of fit. Draft a CV for the role using only verified claims. Show the candidate the material before anything is sent.
4. Apply within the customer’s saved details. Our team decides on every role and every CV; the customer approves neither. Recheck that the service is on and the vacancy is open before each submission. Ask the customer only for a missing detail or a personal declaration, never for a log-in code.
5. Record a submission only with confirmation from the candidate or permitted source. Log interviews and outcomes separately. Never count drafts or approved roles as submissions.
6. Customers get a weekly and a monthly report by email, and find all of them in the Reports tab of their dashboard. For the emails about single applications, use the customer’s email preferences. Keep the job-search mailbox connection separate from account sign-in.
7. Draft LinkedIn and Indeed profile text for the customer to review and apply themselves unless the platform provides a suitable authorised integration.

## Workflow tab

Operations > Workflow is for owners and admins (bookings teammates do not see it). It has two parts.

**Steps.** One row per major step, from website enquiries to interviews, plus outgoing mail and the knowledge library. The main aim is the auto-apply engine: Job scraper (Scrape Studio: jobs that came in, and requests nobody has answered; red after 6 hours, or when a reading of everybody failed), Resume creator (a tailored CV for each new match; waiting means a pending match with no tailored CV yet), Matches to review, Applications sent, Employer replies and Interviews. Each row shows how many arrived in the last 7 days, how many are waiting, how long the oldest has waited, and an Open link to the screen that works that step. The status is a word and a colour:

| Status | Means |
|---|---|
| Moving | Nothing is waiting longer than the step's slow limit. |
| Slow | The oldest waiting item is past the slow limit. |
| Stuck | The oldest item is past the stuck limit, or something failed (an email that failed in the last 24 hours or was held back today, a job search that failed). The row shows how many failed. |
| Not measured | Nothing has happened at this step yet, or the step cannot tell what is waiting. Employer replies are always grey for now: a reply that needs a manual match has no "handled" mark yet, so its Waiting column shows "–" (the Engine issue list still shows those replies). Grey is never "fine". |

The limits are in `WORKFLOW_AGES` in `server/workflow.mjs` (for example a website enquiry is slow after 24 hours and stuck after 48). For Outgoing mail a customer email counts as failed when it was refused 5 times or the Gmail bridge refused it; one the site closed itself ("Not sent: ...") does not. A role whose Apply queue row is closed waits for nobody, so Resume creator, Matches to review and Applications sent leave it out. An automation that listens for "turns Stuck" looks at the steps once an hour. The tab shows counts and ages only, never a name, email address or message. Refresh steps reloads it; opening the tab again after a minute also reloads it.

**Workflow for (one customer).** The switcher above the steps shows the whole team, or the workflow of one customer with a live paid service (newest first). For a customer, every step counts only that customer's rows: their sign-up and CV, paid services not yet delivered, jobs found for them (Job scraper; it waits when they have ongoing job search or application support but no search settings, because the search cannot start without them), tailored CVs, matches, applications, replies, interviews, support questions and service emails. Website enquiries, fit checks, intro calls and the knowledge library are team-wide and show as Team-wide. The choice is kept for the browser tab. The steps still hold counts only; the switcher shows the customer's name. A banner above the map says where the customer is now: the furthest step of their journey they reached (sign-up, CV upload, paid services, job scraper, resume creator, matches, applications, replies, interviews), with what is waiting there and the next step. Earlier steps that still have something waiting are listed as "Also held up", each with a plain reason (for example "No CV uploaded yet" or "No job search settings yet, so the job scraper cannot start"). On the map the current step has a NOW HERE flag and a pulsing outline, done steps a tick, and steps not reached yet are faded; the table marks each step Now here, Waiting, Done or Not yet. The map moves to the current step when it is off screen.

**Expand.** The Expand button on the map makes it fill the work area of the screen; the top bar with the logo and the left menu stay in view, and the browser does not go full screen (the title names whose workflow it is). Escape, Collapse, switching to the table or following an Open link leaves it.

**Knowledge library.** One place for what we tell customers: FAQ answers, facts, policies, services and reply templates.

- Owners and admins edit drafts. Two people editing one entry cannot overwrite each other: the second save is refused with "Someone else changed this entry".
- Only owners publish, archive, roll back, load the starter library, copy templates and acknowledge code facts. Every publish, archive and roll back keeps a version (History) and an activity row in Team that names the entry, not its text. Saved drafts are not versioned, so rolling back an entry with unpublished changes asks first and then discards them.
- Before publishing, the library checks each entry and lists what to fix: no prices on the site, only known placeholders such as `{booking_link}` or `{company_email}`, links only to our site, irishimmigration.ie, WhatsApp or our social pages, and no promises ("guarantee", "we will refund", "we will find you") outside a policy. A policy must name the legal page it follows (for example `/refunds`) and the owner must tick "I checked this against the Terms".
- Live values are never typed in. The number, company email, call length, booking hours, support hours, reply time and how long website messages are kept each have a placeholder, and the check names the one to use. An answer for WhatsApp that holds any other number lists it, and the owner ticks that each is right.
- The same wording rules apply as in the site checks (`server/copy-rules.mjs`): no prices, no "automated", no visa advice, no promises.
- **Reply templates.** A published template entry replaces the template with the same id in Settings; an archived one removes it. The others stay as they are. **Copy current templates into the library** makes a draft of each template that is not there yet, with what to fix. Keep the Templates panel in Settings until every copy is published or archived.
- **Code facts changed in this release** shows when a release changed a fact in code (`docs/KNOWLEDGE-CHANGES.md`). Read the entries it names, then select **I reviewed them**.
- The library also says which services have no published entry, and which entries are for a service that is not on sale.
- Export published downloads the published entries as `gradharbour-knowledge.json`.
- **Publishing is live for WhatsApp replies, reply templates and agents,** for the places ticked on the entry. It does not change any page or sent email yet: that is later work (stage 1b of `docs/superpowers/specs/2026-12-10-whatsapp-agent-design.md` on the `whatsapp-agent` branch).

## Automations

Owners add automations on the Workflow map. Drag from the small dot on the right of a step (or open the step and press Add automation), pick what should happen, then pick the event. An automation shows on the map as its own node after the step. Admins see every automation and its last runs and may press Run test, but only owners create, change or delete them.

**Events.** Each step has its own: New website enquiry, New fit check, Intro call booked, New sign-up, Paid service given, Job scraper finished, Tailored resume created, Match approved, Application sent, Employer reply received, New support question, WhatsApp chat needs a person, ApplyJet needs a person, Email failed for good, Library entry published, Deletion request waiting 21 days, and Step turned red. Step turned red can watch one step or Any step, but not Employer replies or Interviews and offers, which never turn red. Match approved and Application sent leave out a role the customer applied to alone. Application sent fires once, when the application is recorded or the engine sends it: not when its status changes later, and not for a past application that was imported. Deletion request waiting 21 days fires once per request on day 21 (the day the owner task appears, `RETENTION.deletionTaskDays`); GDPR gives one month. The list is `AUTOMATION_EVENTS` in `server/automations.mjs`. An event carries ids and a few plain fields (for example the enquiry's source), never a name, email address or message.

**Filters.** A filter ("Only when source is website") narrows a rule to one field value. Three fields have a fixed list, and any other value is refused when the rule is saved: `service` of Paid service given (the services on the list), `result` of Job scraper finished (ok or failed; a request to Scrape Studio that came to its end) and `reason` of ApplyJet needs a person (captcha, sign-in, account, code or unreadable). An old rule with another value can still be switched off. The other fields take any text: `source` of a website enquiry, `source` and `recommended_service` of a fit check, `kind` of a call and `reason` of a WhatsApp chat.

**Actions.**

- **Create task**: a staff task for a team member, due after a number of days.
- **Email the team**: 1 to 5 team members, through Resend from noreply@ the site's domain. It needs `GRADHARBOUR_RESEND_KEY`; without it a run fails with "Email needs Resend". At most 50 automation emails go out each day (UTC), so the Resend free plan (100 a day) keeps room for sign-in codes and customer mail; past that a run fails with "Daily limit of 50 automation emails reached". An automation never emails a customer.
- **Customer email draft**: makes a draft from a published email template in the knowledge library, for the customer of the event (New sign-up, Paid service given, Tailored resume created, Match approved, Application sent, Employer reply received, New support question). The draft waits in Operations > Messages > Emails to approve with a note naming the automation and the template, and nothing is sent until a team member reads it and presses Send. So an automation still never emails a customer on its own. The template's placeholders are filled from the customer's profile and the live settings; a placeholder with no value, wording the email rules refuse (`server/copy-rules.mjs`), a customer who asked for deletion or a template that is no longer published makes no draft and the run fails with the reason. One draft per event. In test mode the draft is addressed to the owner and marked "[Test]".
- **Call a webhook**: a POST to an https address on a public host (never our own site or a private name). It needs `AUTOMATION_SIGNING_SECRET`.

A check runs every 5 minutes (the `*/5 * * * *` cron). It queues one run per new event and matching rule that is On. A failed run is tried again after 5, 15, 60 and 360 minutes and fails for good after the fifth try; a missing setting fails at once. Each check stays within the 50 database calls and fetches the Workers free plan allows per run, so a burst of events is spread over several checks (about 10 runs a check). A task whose assignee has left the team fails, and a task made for a failed email sends no assignment email. The rule's sheet lists its last runs.

**Test mode.** Every new automation starts in test mode. In test mode a task goes to the owner with "[Test]" in its title, an email goes only to the owner, and a webhook call is marked `"test": true`. Run test sends one made-up event right away and shows the result. The Test mode count in the map toolbar shows how many automations are still in test mode. Turn test mode off only after a test did what you expected.

**Checking a webhook signature.** Each call has the headers `x-gradharbour-event`, `x-gradharbour-delivery` (the same for every retry of one run) and `x-gradharbour-signature: sha256=<hex>`, the HMAC-SHA256 of the raw body with `AUTOMATION_SIGNING_SECRET`. The receiver checks it before trusting the body:

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

// rawBody: the request body exactly as received, as a Buffer, before any JSON parsing.
function fromGradHarbour(rawBody, signatureHeader, secret) {
  const expected = Buffer.from('sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex'));
  const given = Buffer.from(String(signatureHeader || ''));
  return given.length === expected.length && timingSafeEqual(given, expected);
}
```

**Settings.** Deepak sets both secrets himself; neither goes in the repository or in chat:

- `AUTOMATION_SIGNING_SECRET`: 32 or more random characters (`npx wrangler secret put AUTOMATION_SIGNING_SECRET`). Give the same value to the webhook receiver. Changing it breaks every receiver until they get the new value.
- `GRADHARBOUR_RESEND_KEY`: as in `docs/HOSTING.md`.

**Before deploy.** The worker has four crons (`0 8 * * *`, `0 7 * * *`, `*/5 * * * *` and `15 * * * *`). The Workers free plan allows 5 crons for the whole account, and other workers on it use some. Deepak confirms the account's cron count before deploy.

## The dashboards of the customers

Owners and admins see how it goes in two places that look and count alike: **Overview** in a customer's window (that customer) and **Customers > Dashboard** (all of them, with one line for each customer; the dropdown Lead narrows all of it). The page can also show Cards or a Table, and this computer remembers the choice.

- **Four numbers:** Applications sent, Interview stage (at an interview now), Offers, Awaiting reply. A press opens the applications a number counts.
- **Today:** what was sent today against the goal of the day, this week against the weekly goal, the next and the last run, and the last seven days. The goal of a day is a fifth of the weekly goal. Without one it is the most CVs a day, while the tool is on for that customer. In the window Today also holds Start applying, Pause applying and Run now.
- **Reminders:** interviews ahead or without a date, follow-up days that have come, and open tasks about the customer.
- **Latest applications** and **Inbox replies:** the newest 40 of each. Six lines show, the rest comes with scrolling inside the box. The round button with two arrows shows a box or a graph large, and small again. "Not clear" opens the email that a person has to sort.
- **Graphs:** six weeks, where we applied (from the address of the advert) and the kind of job (from words of the title). A bar opens its list.

The customer's own Overview (`/dashboard`) has the same look and says the same numbers: sent, this week, awaiting reply, interviews and offers are counted by rules in `dist/board-parts.js`, and `server/check-customer-board.mjs` holds both sides against each other. Runs, tasks and emails that a person has to sort stay with the team.

An answer is a message of the employer that is more than a receipt, the same as on the page Overview. Accounts of the team and accounts that are being deleted are in no number for everybody. The numbers come from one address, `GET /api/staff/board` (`server/customer-board.mjs`), drawn by `dist/staff-board.js`. An open dashboard follows the news by itself; the one of all customers reads what others did at most once a minute. The rules for places and kinds of job stand at the top of the server file. `check-customer-board.mjs` counts every number a second time.

**Pipeline** in the window shows the roles as a list or as a board: To decide, To apply, Applied, Interview, Offer, Closed. A card opens its role, and its menu More sets another status, which the customer sees.

## Team work

Who does what (`server/team-work.mjs`, migration `0049`). The pages are My work, the Team view, Share out and the menus that give work (`docs/CRM.md`, My work and giving work); each person's days away stand under Team, Team access, "Work", and the values for everybody under Settings, Team work. Until somebody chooses a lead or gives something away, everything stands on the shared list and all other screens work as before.

**The rule.** A customer can have a lead, the teammate responsible for them. A role, message, call, chat or task can have a person of its own. Work is with its own person, else with the lead of its customer, else on the shared list. Somebody who is away is covered by the colleague they chose. Without one, or while that colleague is away as well, the work goes a step further down the same list, for these days only, and the screens say that nobody covers. Somebody who left the team, or whose role may not do this work, counts as nobody. It is worked out each time a screen asks, never copied. Every open item stands with one person or on the shared list, never in two places.

**What counts as work.** Roles in Ready to decide, Ready to apply and Needs a person, messages from customers, website messages, calls, WhatsApp chats that wait or are with a person, tasks, follow-ups, emails to approve and service work in progress. Roles of a customer the team may not act for now are only counted, as stopped. A follow-up, an email to approve and service work are always the lead's.

**Dismiss.** A task that nobody has to do is closed with Dismiss: in the menu behind the three dots (My work, Board, Tasks), in the opened task, and for several ticked ones. It then stands under Done without a person, so it counts for nobody, its history says who dismissed it, and Undo opens it again. An email that somebody has to read is not dismissed but answered.

**Our own mailbox.** The company address (`GRADHARBOUR_PUBLIC_EMAIL`, and gradharbour@gmail.com) is never a customer: it opens no dashboard, cannot be added or given a service, and an account it already has is shown as a team account and counted nowhere (`isCompanyEmail`, `server/facts.mjs`).

**Late, today, later.** A role is due one working day after it came into its step, a message one working day after it came, a call at its time, a task and a follow-up on their day. Weekends and Irish public holidays do not count. An owner changes the days, the days off and the number of roles a day (Settings > Team work). The number of roles a day takes nothing away and stops nothing by itself: My work and the Team view say when somebody has more, and sharing out gives nobody more than that.

**Who may do what.**

| | Owner | Admin | Applications | Bookings |
|---|---|---|---|---|
| Own work and the shared list, also as a board | Yes | Yes | Roles to apply for and own tasks, no lead | Website messages, chats and own tasks, no customer and no lead |
| Work of a colleague, Team view | Yes | Yes | No | No |
| Give, give back, share out, choose a lead | Yes | Yes | No, they take a role in the Apply queue | Only take a website message and give their own back |
| Days away, cover, morning email | Everybody's | Own | Own | Own |
| Roles a day, the values for everybody | Yes | No | No | No |

**Two people at once.** Each item is sent with the person it had on the screen. If somebody was faster, that item stays as it is and the answer says who has it now; the others go through. Every change can be undone with the list the answer gives back. Giving never touches a role that somebody has open: it stays open with them. A role that waits for a decision goes only to an owner or an admin; when many roles are shared out, those with Applications get the others, and the answer says how many wait for a decision. Only an owner or an admin covers for one.

**Somebody leaves.** Less access for somebody in Team access (Applications, Bookings, or No access) first says how many customers and open items this person has and asks who gets them. `PUT /api/staff/access` with `giveTo` gives all their open work to one colleague in the same request: customers they lead, roles, messages, website messages, calls, chats and tasks. With Bookings they keep website messages, chats and tasks, with Applications roles and tasks. A role that waits for a decision and was given to somebody with Applications is with its lead or on the shared list until it is decided. A role that waits for the customer goes too, because it comes back. Without `giveTo` nothing moves and the work shows on the shared list, or with the lead of the customer. The same request again, with `giveTo`, gives it on later.

**The activity log** has a line for each item given, each lead changed and each person who left. A customer never sees a name of the team: not on a page, not in their data export, and their page does not even refresh for it.

**The bell.** Its lines (`staff_notices`, `server/notices.mjs`) are written by the triggers `notice_*` of migration `0054`, in the same step as the change they tell. They hold numbers of records, never a customer's name; the words are made when the list is read, and a line shows only while its reader may open the record. The lines of somebody who is removed from the team are deleted with their access. News from an owner or admin is a row without an address with one line for each reader.

**Emails.** Nobody gets an email for each single thing, but for a form on a computer that waits for a person (at most one every ten minutes, [APPLYJET-WINDOW.md](APPLYJET-WINDOW.md#alerts)). There is one email on each working day to who has something late or due today (at a quarter past the hour in the settings, 08:15 as standard, tried again in the next two hours; the company Gmail sends it when Resend is not set or refuses). "Needs a person" goes to who has the role, at most one an hour for each person, and to the owner of the queue when nobody has it. The team's reminder counts only what nobody has. An email about each task or chat that is given goes only when an owner turns it on (Settings > Task emails, off as standard), and never for a task that is with the lead of its customer. An application with a follow-up day gets no follow-up task: it stands in My work.

## ApplyJet autopilot

ApplyJet finds roles for a customer, builds a tailored CV for each and hands the roles to the team through the Apply queue. Software never approves a role, submits an application or solves a CAPTCHA. It types an emailed code only when an owner turned that on; it is off. It was built on the branch `apply-desk-autopilot-design`, which was merged into `main` on 15 December 2026 (pull request 72). Its design: `docs/superpowers/specs/2026-12-13-apply-desk-autopilot-design.md`. The agent routes are in `docs/AGENT-LINK.md`, the hosted browser in `docs/APPLYDESK-CLOUD.md`, what the agent does in `applyjet/gradharbour/rules/RUN.md`.

**Control** (Operations > Control, `/staff#control`; the old address `#engine` still leads there; owners and admins) is where the tool that finds roles and writes CVs is started, paused and set up. `server/engine-staff.mjs` answers it, `docs/AGENT-LINK.md` lists its routes.

- **Customers:** one line for each customer with a live service or a switch: the state with Start and Pause, what the tool does now, roles to decide, the lead (Team work, above), applications this week against the goal, CVs a day, lowest fit, jobs found and the average CV score of 30 days. A list in a line saves as soon as something is chosen. When somebody else was faster nothing is overwritten: their value stands there, with their name. **More** opens the settings, the customer's window, their runs, their found jobs and their page as they see it.
- **Up to 100 at once:** tick customers, then Start, Pause, Pause until, Run now, Change, Copy from or Use shared values. First Control says for how many it works and who is left out and why, then one button does it. Preview and result come from the same route. **Lead** in the same bar chooses who is responsible for them: it is no setting of the tool, so it acts at once and has Undo. The note for the writer is about one person, so it is never copied and never set for many.
- **Settings of one customer:** Search, Rhythm, CV, Letter and More. Every setting of `server/engine-settings.mjs` stands in exactly one place, says whether the value is the customer's own or everybody's, and goes back to the shared one with one press. A setting that no connected tool reads yet says "Not in use yet".
- **CV and prompts > Prompts:** the five texts that tell the AI how to work: reading an advert, the CV, the letter, human wording, and answers in employers' forms. An admin writes a draft, an owner publishes it, and every version can be used again. Under each text stands what is always added after it and is stronger than it: only confirmed facts, and the like. "Answers in forms" comes to every computer with its next look at GradHarbour, the others with the next CV.
- **CV and prompts > CV templates:** the five looks of the tool and our own templates, for everybody or for one customer. **GradHarbour** is the standard for whoever has no template chosen: the job title first with its dates, then the employer and the place, in calm dark blue. Owners and admins make, change, archive and choose templates. A customer gets one in their tab CVs or in their settings under CV ("Template"). What counts: the standard, the values for everybody, the template, the customer's own single values. A change counts from the next CV. A template that somebody uses is archived, not deleted.
- **More than one CV format** (tab CVs of a customer; owners and admins): up to three looks in their order, with a switch. Number 1 is the template of the next CVs. Where a CV waits for a decision, in the Apply queue and in its panel, `1`, `2` and `3` show the same words in each of them, and Approve takes the one that is shown ([APPLYJET-APP.md](APPLYJET-APP.md), "CV formats").
- **Add an inspiration CV** ("Read a CV you like" in a template): a Word file or a PDF of a CV that somebody likes. The browser reads it: the file is not sent and not kept. Two things can be taken, each with a tick: **its look** (paper, margins, font, sizes, colours, headings, the order and the names of the sections) and **how it is written** (how long, how many bullets and words, which sections, how it begins its lines). Its words, its facts and whose it is are never taken. How it is written stands in the template as short lines for the AI, which anybody of the team can change (`gh.style`); it can never go round the fixed rules. The page says what cannot be taken: columns, tables, pictures, text boxes. A file with a password and a scan are refused with the reason.
- **What a CV was made with:** each new CV keeps the numbers of the prompts, the version of the tool and the template with its values. The tab CVs shows both facts, and a press opens the exact text and the look. Older CVs say "Not written down". The customer sees none of it.
- **Layout of one CV:** the button "Layout" beside the Word file and the PDF (tab CVs, Jobs and the Apply queue; owners and admins). It changes how the CV looks and never its words: the space around the page (top, bottom, left and right, each for itself) and the paper, font, text size, line spacing and colours, the name and the contact line, headings, jobs and bullets. The pages beside it are the pages of the PDF. "Begin with" takes a template, or the layout that was used last for this customer. "Fit on 1 page" makes spaces, margins and text smaller step by step, never under 9.5 pt, and says what it changed. "Undo" takes back one step.
  - **Word, PDF, HTML and LaTeX** download the CV as it stands in the window, without saving anything. The PDF is printed by the browser of the site (the binding `BROWSER`). Without it the other three still work, and the window says so. The plan starts one browser every 20 seconds and has 10 minutes of them a day (a PDF takes about one second), so a second PDF right after the first waits its turn, up to half a minute. LaTeX is made for pdfLaTeX, XeLaTeX and LuaLaTeX.
  - **Use for this CV** makes a new version with new Word and PDF files. The words, the letter and the score stay. An approval is taken back, and the team decides again. It is not offered for a role that is sent, closed or declined, while the tool writes this CV, or for an older version.
  - The fonts of Word are not free, so the window and the PDF use free fonts in their place. Their letters are exactly as wide for Calibri, Cambria, Arial, Helvetica, Times New Roman and Georgia, and nearly so for Garamond, Palatino Linotype, Verdana and Trebuchet MS. The Word file names the real font. With the last four a line can break in another place in Word: look at the Word file when a page is full to the last line.
- **Defaults:** the values for everybody and for the team, among them the owner of the queue, how many customers one run works on, and the cloud runs a day. Owners change them, admins read them.
- **Runs:** each run with its steps, the roles and CVs it made, what it left out and why, and what waits for a person. A failed one has "Run again".
- **Older engine**, the folded last row, is the engine from before ApplyJet. Its switches show only while that engine is connected or running. A bookings teammate sees only this row, and the server refuses the rest.

Start works only when the customer has a CV, Application Support turned on, a live paid service that covers applying, and target roles and locations; if not, the line names what is missing and leads to the place that repairs it. The Overview of the customer's window has Start, Pause and Settings too, and says in one sentence when one of the two switches (their applications in Details, the tool here) is off. **Facts for the CV** in Details holds the draft of what a CV may say next to the confirmed text; nothing that still says "to be confirmed" can be confirmed, and while nobody confirms the tool goes on with the last confirmed text, or writes no CV when there is none. **Adverts ask for this**, under the text, lists the skills that waiting roles need for 85 and that no fact says (`engineFactsAsked`): whoever knows the customer presses the true ones, they are added to the confirmed text, and a computer goes on with those roles. The window of Start says how many there are, whether forms fill themselves in after Approve, and why the last run made no CV.

**Pause until a day** stands beside Start and Pause: in the line, in the settings and for up to 100 at once (`change: { pausedUntil: "2027-01-06" }`). The day lies after today and within a year. The line, the settings and the customer's window say "Paused until 6 January". On that day from 08:00 in Dublin the 5-minute check presses the same Start, one customer each time, whatever the switch for ready customers says, on a Saturday or a holiday too, because a person chose the day. The log says that it started by itself, and the customer gets the email that every start sends. Who cannot start then (the service ended, the permission to work ended, no CV) stays paused without a day, with a line in the log that says why and the task "ApplyJet did not start again" for the lead. A person can start earlier, choose another day, or take the day away: every start and every pause without a day does that.

**Ready customers start by themselves** (off until an owner turns it on: `team.autoStart`, `PUT /api/staff/engine/defaults`). The 5-minute check then presses Start for one customer each time, the one whose service was given last first. It does so only in the support hours (Settings > Support) and never on an Irish public holiday, because the customer gets an email with the start: a customer who is ready at night starts when the team opens. It is the same Start, so an expired permission to work, an ended or stopped service, a missing CV, missing facts or a deletion request stops it, and the customer gets the same "Application Support has started for you" email. It starts only customers nobody ever started: one the team paused stays paused. While it is on, a new customer who must wait can be kept back only by pausing Application Support for them. The activity log names the system, not a person.

**Who decides a role.** The team always does: staff with Operations access approve or decline each role in Ready to decide. Decline asks why (wrong level, wrong kind of role, wrong place, not this employer, pay too low, right-to-work wording, needs another language, other); the next runs rank similar roles lower. **Results by source** at the foot of the Apply queue counts the last 90 days of roles by where they were found and by job-site system: found, approved, declined, applied, interviews and offers. The customer never decides a role (their dashboard says our team is reviewing it), and no consent, customer confirmation or owner switch is needed for the team to decide. The customer's service, permission and right-to-work checks still apply, and the final submit still needs a named team member.

**Owner settings** (Control > Defaults; owners change them, admins read them): who gets the notifications (default the first site owner), `accountAccessLive`, how many customers one cloud run works on at once (1 to 8, default 4), `cloudLive` and the owner's own WhatsApp number for phone alerts. The page only says how `cloudLive` and `cloudCodes` stand, and for how many customers the ApplyJet window fills in real forms: an owner switches that in the settings of one customer (`windowFor`). Every one starts off or empty.

### Jobs found

Operations > Jobs found (owners and admins) has what Scrape Studio finds: open jobs from employers' own sites, their hiring contacts, and the team's requests to it. Scrape Studio runs inside GradHarbour: no key, no other server, and no computer that has to be on.

**Jobs** is a job search: what, where, and filters for remote jobs, the day posted, countries, languages, level, job type, pay and employer. To start with it shows jobs for which English is enough, and says how many more need another language. **Saved searches** are for the whole team. A press on a job opens it beside the list, with who hires there and **Add to their list** for a customer. ApplyJet then writes the CV, and the role waits in the Apply queue for a decision.

Jobs that suit a customer are suggested by the 5-minute check. Choose the customer under **Jobs for**, tick the ones you want and press **Add 4 roles**: they become normal roles in the Apply queue, where somebody decides them. **Skip** takes the ticked ones away, **Undo** takes the last ones off again. Nothing is added by itself unless a person sets "Jobs found" to **Add** in Settings. **HR emails** has the people who hire, with a search of its own. Under **Requests** stands first what is read and kept: the countries, how old an advert may be, how many days a job stays after its employer last showed it (7 to start with), and whether every employer is read on weekdays. Under it ask for a search in full, an employer, the hiring contacts of an employer, or a full read, once or on weekdays: it begins at once, and **Show 12 jobs** opens exactly what it found. **Employers** lists whose jobs are read, with **Stop**, **Read again** and **Add an employer**. How it works and what to do when something is wrong: [SCRAPE-STUDIO.md](SCRAPE-STUDIO.md).

### HR emails

Operations > Hiring contacts (owners and admins). The team writes to people who hire, from each customer's own job mailbox. Three locks stand before every email, and publishing the site opens none of them:

1. The helper sits in that customer's mailbox and says that it may send.
2. An owner pressed **Allow sending** in Control > HR outreach, with three ticks: the privacy page is live, the solicitor has answered about the licence, and a test email arrived.
3. A teammate looked at a round and pressed **Start**.

**People > Upload** takes a CSV file or pasted rows. Only Ireland is open. Nobody is written to without a country, a link and a day of the source. **Start outreach** (top of the page, the card HR emails, ticked rows on Customers and in Control) is one sheet with four steps: for whom, people, emails, start. It says what still blocks sending and what repairs it. A list is pasted as it is: Excel rows, addresses, or "Name <address>, Company". Closing keeps the draft. **Answers** has what came back; one press says what an answer means. A no counts for every customer, for ever. **By role** makes one email for one job, to copy and send by hand.

**Stop all** (Rounds and Control) works at once and may be pressed by every owner and admin. Only an owner allows sending again. What a mailbox took in the last 3 minutes may still arrive. The site stops by itself when more than 4 in 100 emails of a week come back.

Before a database is restored, press **Stop all**: an older copy does not know which emails left after it was made. After the restore, stop every round that runs and make new ones. The older copy also does not know who said no after it was made: before the restore, save the table `hiring_contact_optouts` (an address, or `*@website` for a whole company), and upload it again afterwards (**People > Upload**, "People never to write to").

### Apply queue

Operations > Apply queue (owners and admins). The red count on the tab is the roles waiting for a person that nobody holds.

What can be done now stands first: roles of a customer who is paused come last in every order, and in Ready to decide a role with its CV stands before one without, because nothing is approved without a CV. A role that waits only because nobody confirmed the facts says so and has the button **Confirm the facts**. `/staff#apply-queue?customer=<id>` opens the roles of one customer, `/staff#customers?customer=<id>&tab=details&part=facts` their facts.

**A role without a CV.** Its row says why there is none, and offers the way on:

| The row says | Button |
|---|---|
| The facts are too thin, with the words the advert asks for | **Add true skills**: opens the customer's facts, with one button for each missing word |
| Nobody confirmed the facts | **Confirm the facts** |
| No program can read the advert | **Paste the advert**: open the posting, copy its text, paste it. At least 60 words. The CV is then asked for by itself |
| The CV did not pass its check | **Write it again** |

The pasted text takes the place of an older one, stands in the role's window under The advert, and is used for the CV and to prepare an interview. It is not possible after the application was sent or while the customer is leaving.

**On the computers.** For owners and admins, while the ApplyJet window is open on a computer of the team: how far each form there is, its question, and **See it live** for the steps that only a person does. A form that waits sends an alert to every owner and admin, by email and, for who set it up, on their devices and on Telegram; its link opens the form live, after the log-in. Each person chooses under the bell > **Your alerts**. The whole of it: [APPLYJET-WINDOW.md](APPLYJET-WINDOW.md#alerts).

**Forms ask for answers.** At the top of the page, and of My work, stands one card for each customer whose form asks something that neither the saved details nor the AI could answer. The AI goes first, when a computer of the team is on: the role says "The AI answers its form", and its answers stand beside the filled form with the facts they come from. Tap the answers and press **Save and go on**: the forms go on one after the other, and each line says how far it came. "Use it for later forms too" is ticked: the same thing is not asked again. A consent box is ticked for that one form only, by the person who taps it. A PPS number is never asked: no application needs it, and its box stays empty. What was answered stands in the customer's window under Details > Answers for forms.

| State | Means | Next states | Time limit |
|---|---|---|---|
| Ready to decide | A role found for the customer; the team approves or declines | Approve or Decline. Closed only when the role was stopped or its customer cannot be applied for now | The team's reminder (below) |
| Ready to apply | Approved, CV built; a person applies | Needs a person, Applied, Closed | The team's reminder |
| Needs a person | A CAPTCHA, a sign-in, a new account, a log-in code or an unreadable page (the reason shows on the row) | Waiting on customer, Applied, Closed | The team's reminder |
| Waiting on customer | The customer was asked for one detail on their dashboard, never for a log-in code or a CAPTCHA | Needs a person, Closed | Customer reminder at 24 h; back to Needs a person at 72 h |
| Applied | Proof recorded | Reply, Closed | One follow-up task on the follow-up date while the employer is silent, and a reply task. An application saved without a date gets the customer's own number of days after it was sent (`gh.follow_days`: 5, 7, 10, 14 or never, 7 as standard); an application older than 90 days is not chased |
| Reply | The employer answered | Closed | |
| Closed | Left the queue | | |

On a row:

- **Take** (2 hours, one person at a time; an owner may act without taking). A take needs the posting checked as still open in the last 24 hours, so **Take** first asks "Is it still open?", with a link to the posting. A role in Applied or Reply needs no check, because its posting is often gone by then. **Release** gives it back.
- **The job is closed.** Answer "No, the job is closed" to Take, choose "The job is closed" under Decline, or press **Mark job closed** on a role you hold. The role closes as the employer's doing: the customer reads that the employer closed the job, and similar roles are not ranked lower for it. A role still to do says **Advert closed** when Scrape Studio saw its advert closed after the last time somebody saw it open; then **Mark job closed** stands first: look at the posting. Only with the setting "Close a role nobody decided when its advert is closed" (off from the start) such a role closes by itself, and Jobs found has **Put back** for 24 hours.
- The role on a row opens its posting while the role is still to do.
- **Open portal** (the role's link, for the holder), **Mark needs a person** (choose the reason), **Ask the customer** (a note of up to 500 characters; never type a password or a code; not offered for a log-in code or a CAPTCHA, which stay with the team), **Mark applied** (the confirmation number, or tick that you saw the confirmation screen) and **Close** (asks first). Closing a role nobody applied for also declines it, so the customer's list says so.
- Ready to decide shows **Approve** and **Decline** on every card. A role a team member adds by hand always comes here, because a person chose it; when it looks like a duplicate, its note says "Looks like a duplicate: ...". Only roles ApplyJet found are closed as duplicates by the site itself.
- A row shows the reason instead of its buttons when its customer cannot be applied for now (ApplyJet or their applications are paused, their service is off or has ended, their permission to work has expired) or when the role was stopped. Approve, Take and every step forward are refused. Saying no sends nothing, so an owner, or the person who holds the role, can still close it, or decline it in Ready to decide; the activity log says it was done after the block. A take lasts 2 hours and cannot be renewed on such a row, so after that an owner clears it. The person who holds it can also still record Applied, for an application that was already sent.
- The roles of a customer who asked for deletion leave the list, and nobody can move them.
- A role whose application is recorded moves to Applied (or Reply) by itself within the hour, whatever its row said, so the numbers count only work that is still to do.
- A role that is over (the customer stopped it, the team declined it or its job closed) but still has an open row gets no reminder, no task, no return after 72 hours and no line in the hourly email. Such rows are from before 23 December 2026; an owner, or the person who holds the role, closes them.
- Every move is checked again on the server and written to the activity log. The page only shows what you may do.

**Cloud controls** (off until an owner turns on `cloudLive`; the browser is Cloudflare Browser Run, `server/applydesk-browser.mjs` with the `BROWSER` binding, and without that binding Start answers "The cloud browser is not connected yet."). For a Ready to apply role you hold:

- **Start in the cloud** opens a session that fills the ordinary fields and uploads the tailored CV, then stops. States shown: Opening the page, Filling the form, Waiting for a person, Apply by hand in the live view, Ready to submit, Submitting, Submitted, Closed, Did not finish.
- **Open live view** shows while the session is running, waiting, ready to submit or by hand. It opens the hosted browser in a new tab.
- **Done, continue** after you finish a step in the live view (a sign-in, a code or a CAPTCHA). If the page still needs a person the server says so and the session stays paused.
- **Approve and submit** only on Ready to submit. It asks you to confirm that you checked the filled page, is audited by name, and is refused while `GRADHARBOUR_SUBMISSIONS_ENABLED` is not `true` ("Employer submissions are disabled. Nothing was sent."). It is never offered for LinkedIn or Indeed roles: a person sends those by hand.
- **Close session** wipes the session (the role's own **Close** takes the role out of the queue). A session is also wiped after 15 minutes idle while software has it, or 2 hours idle while a person has it (paused, manual, review).

### Connections (customer job accounts)

Open a customer and go to **Account**. At the top of the job accounts stands what happens with new accounts on career pages: the password they get, and two switches of an owner ([PASSWORDS.md](PASSWORDS.md)). **Add** a site's login (the password box is always empty; it is never shown back) and press **Show password** when you apply (logged). Under **More**: **Change**, **Something is wrong** with a reason when a log-in fails, and **Remove** when the customer closes the account. To get a login from the customer, press **Link for the customer**, copy the link at once (it is shown once) and send it to the customer yourself. It works once, for 48 hours. When they use it, the row shows "Received from the customer". Glassdoor roles, like LinkedIn and Indeed, are applied by hand only. Details: `docs/APPLYDESK-CLOUD.md`.

### Notifications

- A role entering Needs a person makes one task, due today, with the customer, role, reason and a link to the row. It is with the lead of the customer (Team work, above), else with the owner of the queue; so are the other tasks ApplyJet makes about a customer. The owner gets one email an hour listing the new items, not one per item. A role waiting for a log-in code is marked "Live: open it now": take it and press "Get log-in code", which reads the customer's connected job mailbox. The code runs out in minutes. If it went to the customer's phone, close the role.
- A cloud session that pauses or is ready to submit also sends the holder (else the owner) an email and the owner a WhatsApp message. They name the reason, never a code or a password.
- Ask the customer sends one email to the customer's sign-in address and puts a notice in their dashboard messages. It never asks for a log-in code or an approval, on any channel.
- The team's reminder is one email to the owner of the queue for all roles that wait. It says how many wait for each customer (to decide, to apply for, need a person) and links to the Apply queue. It goes when the oldest role has waited 4 hours, and again every 4 hours while roles wait, but only in the support hours (Settings > Support) and never on an Irish public holiday. The number of hours is a setting for everybody (`team.remindHours`: 2, 3, 4, 8 or 24). Not counted: roles of customers whose service is paused, stopped or over, whose permission to work has expired or who asked for deletion, and a role somebody took in the last 2 hours. Until 24 December 2026 each role had an email of its own, after 24 hours.
- A customer who was asked for a detail gets one reminder after 24 hours, unless their service is paused, stopped or over. A reminder that fails is tried three times, then one owner task "ApplyJet reminders failing". Three failed runs in a row for a customer make an owner task, and so does a tool that is missed (Alerts, below). A disconnected job mailbox is reported to the customer.
- Each customer gets one weekly email on Monday and one monthly email on the 1st, whether ApplyJet or a person sent the applications. The 08:00 UTC run on Monday makes the first 20 weekly reports, the hourly run makes the rest and the monthly ones, 20 a run, and the 5-minute job sends four at a time. `docs/CRM.md` ("Customers: weekly and monthly reports") says who gets one. ApplyJet has no weekly email of its own any more.

### Computers of the team

Team > Computers shows which computers work, for whom, and what stops one. Each owner and admin adds their own with one line; an owner allows those of the admins ([COMPUTERS.md](COMPUTERS.md)). While one is added, each step is seen there.

### Start applying

The button in a customer's window and in the menu More of their card opens one window (`dist/staff-start.js`). It asks who is responsible, who steps in when they are away, which computer works, and how many CVs a day at most. Under that it shows what is ready and what is missing, each with the button that puts it right: service, CV and answers, the facts from the CV, a computer that is on, the inbox of the customer (**Send link**), and whether sending to employers is switched on. **Start applying** gives the first work out at once. While it is on, **Who does it** opens the same window.

The line under it says what happens now: which computer is at what step, what is ready to look at and what only a person can answer.

### Cloud run

A Claude Code cloud routine can start ApplyJet every hour (`docs/APPLYJET.md`, `applyjet/gradharbour/rules/RUN.md`). It finishes with counts and short reasons only. Run summaries show in the customer's window.

### Open for the founder

- Cloud apply on the job-board route (LinkedIn, Indeed or Glassdoor) pauses for sign-in; a person signs in inside the live view (ruling of 15 Dec 2026). Software never types a password.
- Settled 15 Dec 2026: the team signs in by hand to the customer's own accounts on job sites with the audited vault reveal; software never types passwords or codes there and never auto-applies. On the career pages of employers the ApplyJet window signs in since 31 Dec 2026, where an owner switched it on ([PASSWORDS.md](PASSWORDS.md)). `applyjet/gradharbour/rules/PLAYBOOK.md` says the same.

## Mail to support@gradharbour.com

The worker reads mail sent to `support@gradharbour.com` (`server/support-inbox.mjs`, Worker `email()` handler). A sender who is a customer (sign-in email or connected job mailbox address) and whose mail passes DMARC (or DKIM or SPF aligned with the From domain) lands in that customer's support thread and shows in Operations. Anyone else becomes a website message with source "email". Mail that fails SPF, DKIM or DMARC, is over 1 MB, looks like it holds a log-in code or is sent to another address is stored as rejected without its text, with no thread and no message. An SPF fail does not count when DMARC passed (ordinary forwarding does that). A person whose mail is over 1 MB or looks like it holds a code gets it back with the reason, so they can write again, and the owner gets one task for each kind while it is open ("Mail to support@ was refused: ...", without the address); automatic and list mail gets no answer. Auto-replies, bulk or list mail and mail from our own domain are stored with neither, and are never forwarded. A copy of the rest goes to the first owner email; if that address is not a verified Email Routing destination the forward fails, is logged by name only, and the mail stays stored. Message bodies are never logged. Customer mail goes with the customer on deletion; other mail goes with website messages in the daily cleanup.

**What Deepak does (once, in Cloudflare):**

1. Before turning on Email Routing, check the existing MX records of gradharbour.com in Cloudflare DNS.
2. Turning on Email Routing replaces the MX records. If another mailbox (for example Google Workspace or Zoho) receives @gradharbour.com mail today, do NOT turn it on. Instead add a forward from that mailbox to a Worker address, or use a subdomain such as support@mail.gradharbour.com (then the worker's expected address in `INBOUND_ADDRESS` and the own-domain check need that subdomain too).
3. Add the rule support@ -> Worker `www`.
4. Verify the owner forward address (Email Routing > Destination addresses), so the forwarded copy is accepted.

No binding or secret is needed to receive mail.

**Receipt to the sender.** A proven sender (a customer or anyone else) gets one plain email back: "We received your message", saying a member of the team will read it, when we reply (the default reply time, `CRM_DEFAULTS.support.replyTime`; the one an owner sets in Settings is not used here), and that they can reply to add anything. It goes from the usual sender (`serviceMailSend`; through the Gmail bridge for non-customers when that is the only sender). At most one receipt a day per address and 40 a day in all. Mail that failed the checks, auto-replies, list mail and mail from our own domain get none. Each receipt, or the reason one was not sent, is in the Team activity log without the address.

**The team's answer.** A reply saved in Messages > Support inbox always shows in the customer's dashboard, and one email goes for each saved reply. A customer who wrote by email gets the reply in full, at the address they wrote from; the words an email may not hold (an exclamation mark, a currency sign, a promise) are refused before saving. A customer who wrote in the dashboard gets a short notice, "We answered your message", with a link to their dashboard and no text of the reply. The email is a `service_mail` row (`support-reply-<message>-<time>`), so a refused send is tried again, and the answer of `PATCH /api/staff/support/:id` says whether it went (`emailed`, `emailKind`, `emailNote`). Saving the same reply again sends nothing, and a waiting AI draft for the same email is discarded. The email also goes to a customer whose account is being deleted, because a person wrote it to answer them; no other customer email does (`serviceMailKept`). When it waits over 6 hours it counts in the alert about waiting customer emails, like the others. The list marks messages that came by email (`byEmail`), were shortened (`cut`, over 2,000 characters) or had files (`attachments`); the full email is in the owner's mailbox.

**Emails to approve.** An application that was sent makes no email here: the customer sees it in the dashboard and in the weekly report. A waiting draft is checked again before it is sent. It is marked "Cannot be sent" with the reason, and only Discard works, when it is no longer true: the employer update was removed, the service no longer ends on that day, or the account is being deleted. The same goes for an AI answer to a message that a person answered or closed since then, and for tips, offers and missed call emails to a person marked Do not contact. A send that stopped part way can be sent again or discarded after 10 minutes; it may already have gone, and only Resend stops a second copy, for 24 hours. Drafts need Resend, Cloudflare Email Sending or the gateway: the company Gmail bridge cannot send them, and the screen says so.

**AI draft answers (off by default).** An owner can switch on "Make AI draft answers to support@ mail" in Operations > Messages > Emails to approve. Then the 5-minute check asks Claude (`ANTHROPIC_API_KEY`, model `WHATSAPP_AI_MODEL` or the default; both already used by WhatsApp) to answer a support@ mail from the last 48 hours using only published FAQ, fact, policy and service entries of the knowledge library. The answer becomes a draft marked "Support answer (AI draft)" with a note naming the entries it used, and is never sent until a team member checks every word and presses Send; a sent answer to a customer is added to their support thread, and the website message of anyone else is marked Replied. Mail about visas, permits, refunds, complaints, legal matters or deletion is left for a person, and an answer with a price, a promise, visa words, a link to another site, an entry the library does not have or anything the email rules refuse is dropped. Each mail is asked about once; at most 30 drafts a day and one per check. Without `ANTHROPIC_API_KEY` no AI draft is made and the receipt still goes.

## Job mailboxes

`docs/JOB-MAILBOX.md` is the one page: the steps a founder does once at Google and in Cloudflare, how a mailbox is connected, and what to do when one stops or goes quiet. In short: the first way is the connect email. It goes out by itself when a customer is started, with one reminder, and somebody can send it ("Send connect email", for one customer under Account or for many in Control): the customer presses one button and we may read that Gmail, for at most 100 people until Google has reviewed our app. The other way is forwarding: each customer can have an email for applications (on the CV and in forms) and a personal one that gets a copy of the reports. The mailbox of the first one forwards to a secret address `jobs+...@gradharbour.com`; the Worker reads each mail with the rules of the employer emails and moves the role. Owners and admins see and change it under the customer, Account, "Job mailbox". Control has the column "Mailbox". Messages > Job inbox has every email about an application, and opens the whole one out of the customer's Gmail. The task "Job mailbox is silent" comes once, after 2 days without a mail while applications wait.

## Alerts, backups and retention

`server/ops-alerts.mjs`, `server/backup.mjs` and `server/retention.mjs` (audit items 80, 81, 84, 85 and 88). They run on the hourly cron `15 * * * *` in `wrangler.jsonc`, which uses the existing `scheduled()` handler in `server/worker.mjs`.

**Every hour (self-check).** The self-check looks for problems and keeps them as alerts in `ops_alerts`:

- a daily job that failed or did not run (backup, retention, deletion reminders, website records clean-up, service emails, weekly and monthly reports, founder digest), or has never run once it was due (amber, from the first self-check plus the job's own late limit); every scheduled run is recorded in `ops_runs` (the 5-minute automations tick only when it fails; 3 failures in 24 hours make an alert);
- the 5-minute job (QA 17 Dec 2026): each finished tick stamps `automation_state` `tick_done`, and with no stamp for 30 minutes a red alert opens ("has not finished since", or "has never finished"). Each step of the tick keeps its own errors so the others still run; the steps that failed are recorded as one `ops_runs` row (`automation-steps`, step names only, shown as "Steps of the 5-minute job"), and a step that failed 3 times in 24 hours makes an amber alert naming it;
- customer emails: any a sender refused in 24 hours (the activity log's "Email not sent" rows, ApplyJet's too), and any due over 6 hours ago and still not sent;
- the company Gmail bridge, when it is on: no claim for an hour, or a script older than `docs/crm-bridge.gs` (its `VERSION`);
- the tool that finds roles and writes CVs, while at least one customer is running and may be worked for (`engineLife`, `server/engine-link.mjs`): no sign of it for 6 hours is a red alert and one owner task. A sign is any call of a key that has sent a beat, the beat of a run, the end of a run or a Start. When its last beat said when it starts again, the alarm waits until an hour after that time (a day at most), so a night off is no alarm. What to do: check that the computer it runs on is on and online, open the tool there and start it. A run that was not heard of for an hour while the tool still answers is an amber alert: start the run for that customer again;
- daily backups off (no `BACKUPS` binding);
- 5 or more server errors in 24 hours (counted per route in `ops_error_counts`);
- a deletion request 28 or more days old (red; GDPR gives one month), and an account that should have gone by itself and is still there after 31 days;
- an agent key that ends within 14 days, or has ended;
- a Scrape Studio outside has sent nothing for 3 days (only while there is a live key for one; the one inside needs none);
- deleted CV files still in storage after a day, failed emails about forms and calls, no way to email alerts;
- the application service health issues (`pilotHealth`), when `GRADHARBOUR_SERVICE_RUN_KEY` is set.

An alert that is no longer found is marked resolved. The owners (`GRADHARBOUR_OWNER_EMAIL`) get one email listing every open alert when one of them was not emailed in the last 23 hours, so each problem is emailed at most once a day while it lasts. The email goes through Resend (`GRADHARBOUR_RESEND_KEY`), else the company Gmail bridge (`GRADHARBOUR_BRIDGE_KEY`). Alerts and their emails name problems and counts only, never a customer. Owners see the alerts, the last run of each job and the backup state in Operations > Overview > Alerts; "Check now" runs the self-check without email.

**Uptime monitor.** `GET https://gradharbour.com/api/health` needs no key and returns only states: `{"status":"ok","database":"ok","selfCheck":"ok","checkedAt":"..."}`. It answers 503 when the database does not answer or the self-check has not run for 2.5 hours (a stopped cron). Point a free outside monitor (for example UptimeRobot or Better Stack, every 5 minutes, alert to both founders) at it. `selfCheck` is `pending` until the first hourly run after a deploy, for at most 2.5 hours after the monitor first asks; a self-check that never ran after that is `late` with 503. The older `/api/background/health` (with `GRADHARBOUR_HEALTH_KEY`) still serves the application service runner.

**Error logs.** A server error is logged in Workers Logs as `GradHarbour request failed:` with the request id (Cloudflare's `cf-ray`), method, route with ids replaced by `:id`, error name and code location. The error message and request data are never logged, as they can hold personal details. One message is the exception, for it names no person: `no such table` or `no such column` with its name, which means that a migration is missing. A daily job that fails for it says so in its alert. The answer carries the same id in `X-Request-Id`, so a customer or teammate can quote it.

**Daily at 03:15 UTC (before the self-check).** The clean-up and the reminders run first, so a backup that fails never stops them; the self-check of the same hour records and alerts the failure.

1. Retention limits (`server/retention.mjs`, all periods in the `RETENTION` object there).
2. Deletion reminders: a deletion request 21 days old gets one task for the first owner, due at day 28, naming no customer. From day 28 the red alert above. An account without a service has a day of its own, so it gets no task (see "Accounts without a service" below).
3. Backup (`server/backup.mjs`) into the private bucket `gradharbour-backups` (binding `BACKUPS`):
   - `d1/<date>.ndjson.gz`: every database table as gzipped NDJSON. Line 1 describes the file; each further line is `{"t": table, "r": row}`. Sign-in sessions, sign-in attempts and codes, mailbox sign-in states, rate-limit rows, what somebody said to the ApplyJet app and the jobs of Scrape Studio (they are read again) are left out.
   - `files/<key>`: a copy of every object in `gradharbour-uploads` (CVs, Word copies, confirmation screenshots), copied again when it changes, at most 300 per day (the rest the next day).
   - Database exports are kept 30 days. A file deleted from the uploads bucket (a CV replaced, a customer deleted) has its copy deleted 30 days later, so a backup never keeps erased data longer than 30 days.
   - Without the binding the run is recorded as skipped and the owners get a red alert.
   - A file that cannot be copied is tried again the next day; the others are still copied, and the run is recorded as failed. A database export that fails does not stop the file copies.

**Rows the 5-minute job reads.** Cloudflare's Free plan also counts rows: 5 million read a day for the whole site. An ordinary run asks only for what came since the last one, through indexes, and `server/check-free-plan-limits.mjs` fails when one of its queries goes through a whole growing table. Counted by Cloudflare's local database on 24 December 2026 with 100 customers, 20,000 roles, 5,000 applications and an automation for every event: 328,199 rows a run before, 2,999 now, and 35,631 in the one run an hour that also makes the follow-ups and looks at the steps. That is about 1.6 million a day every 5 minutes and about 2.9 million every 2 minutes.

**Why the check stays at 5 minutes (25 December 2026).** The rule was: every 2 minutes only when that uses less than a quarter of the free day, which is 1.25 million rows. Counted again with 200 customers and 20,000 roles: 4,359 rows an ordinary run and 39,391 in the one run an hour that does more. Every 2 minutes (720 runs) is about 4 million rows a day, more than three times too much. Every 5 minutes (288 runs) is about 2.1 million. So the cron, the alert after 30 minutes and the limits of each run stay as they are. Open screens do not wait for this check: they ask for themselves what is new (`docs/ARCHITECTURE.md`, 5.5).

**Rows an open Operations page reads.** Counted the same way with 200 customers, 20,000 roles and 5,000 applications: the numbers on Overview 35,048 rows (10,934 of them for the graph by week, counted on 25 December 2026), the customer list 48,892, one customer 1,013, and the question whether anything is new 2 (13 with news). An open Overview or Pipeline therefore asks for the first two only after news, and at most every minute up to 500 applications, one minute later for each 500 more (11 minutes at 5,000). The customer list asks for one changed customer at most once a minute, and for the whole list with one more minute for every 20 customers. The free day carries about 60 such refreshes. When that is not enough, the paid plan is the answer. Count again before the limits change.

**Database calls.** Cloudflare's Free plan gives each scheduled run 50 database calls (one `batch()` counts as one). `server/check-free-plan-limits.mjs` keeps the 03:15 run, the Monday weekly reports, the monthly reports, the 07:00 service emails and an agent sync at 45 or fewer with 60 customers. The backup reads up to 10,000 rows per call and may use 24 calls. A database that needs more ends the export with `BackupTooLarge` in the "Daily backup failed" alert: raise `BACKUP_CALLS` (`server/backup.mjs`) after moving to the paid plan, or shorten a retention period.

**Retention limits.** The privacy notice periods stay where they were: website messages 90 days and mail to support@ from people who are not customers 90 days (`public.mjs`, `facts.mjs`), fit checks and call bookings 12 months (`public.mjs`), job-site logins 30 days after the service ends (`applydesk-vault.mjs`). The periods below are cautious ones; the privacy notice states them too (`server/check-public-legal.mjs` compares the pages with `RETENTION`):

- WhatsApp messages: 90 days. A chat with no message left goes too; a number that opted out stays, with the name cleared, so the opt-out is kept.
- Activity log: 12 months.
- Contacts imports: 12 months (the import record only; the people and companies stay).
- Mail to support@ that was refused or a duplicate: 30 days.
- Mail to support@ from a customer: 12 months (their thread stays in their support messages until the account is deleted).
- Confirmation screenshots: 12 months after the cloud session closed (proof an application was sent, for Interview Guarantee claims).
- Job-site logins of a customer with no paid service: 30 days after they were last saved.
- Hiring contacts at employers: 24 months after the record last changed, unless a customer's application record still names them (a "sent by hand" mark, which goes when that customer is deleted). The do-not-contact list is kept for ever.
- HR emails (`OUTREACH_KEEP`, `server/outreach-keep.mjs`): sent ones and their answers 365 days, ones that never left 30 days after the round, rounds 365 days. A first email that still waits 45 days after Start, and a second one 10 days after its day, is stopped. A named person from an upload to whom nobody wrote: 30 days, also when an email still waits for them. A person who got an email: 365 days after the last one.
- Which marketing email went to whom: 90 days after everybody had it (`MAILING_KEEP_DAYS`, [EMAIL-MARKETING.md](EMAIL-MARKETING.md)). The numbers of the email stay.
- Jobs from Scrape Studio: 7 days after their employer last showed them, or the days the team chose under Operations > Jobs found > Requests (5 to 90). Finished requests to it: the same days. The employers it reads stay; one is only switched off.
- What somebody deleted on the Database page, or a website message, a task or a company on its own page: 30 days, so that it can be put back (`DP_DAYS`, [DATABASE-PAGE.md](DATABASE-PAGE.md)).
- The lines of the bell, and the news for the team: 60 days.
- Job runs, error counts and resolved alerts: 90 days.
- Accounts that never had a service: 28 days after an owner deleted them on the Database page, or after the person did in their dashboard. Both get an email that says the day. No account goes because of its age.
- What the team asked the tool that finds roles, and its runs: 90 days after they ended (one that never ended: after its last sign of life). The report of a run stays with the customer.
- What somebody said to the ApplyJet app on the website: one day at most, and as a rule a minute, because it goes when the answer was read ([APPLYJET-APP.md](APPLYJET-APP.md), "Wishes"). It is in no backup.
- Backups: 30 days (above).

**Accounts without a service** (`server/accounts.mjs`; what it means for the team is in [DATABASE-PAGE.md](DATABASE-PAGE.md), "Accounts without a service"). The team keeps, churns or deletes them; nothing goes by itself. Two hours of the night belong to those that were deleted, inside the 5-minute job. At 04:05 UTC it notes when older accounts were last used, and gives a new day to an account whose email could not be sent. That run is recorded as "Accounts that leave" and is missed when it does not come. From 04:15 to 05:55, every ten minutes, one account whose day has come is deleted, whoever asked for it first. The automations keep every second run in these two hours.

**Deleting a customer** (a request of theirs: Operations > Control > Older engine > Needs attention, `/staff#service-operations`; without one: Operations > Database; owners) removes their account data, CV files, screenshots, job-site logins, collect links, the apply queue and cloud sessions, their own settings, facts, orders and runs of the tool that finds roles, and also what they sent before they were a customer: website messages, fit checks, call bookings, mail to support@, email drafts and queued emails to them, their Contacts record and their WhatsApp chat (matched on the phone numbers they gave). What they sent from another address goes too, when the team merged that contact into theirs in Contacts or when it is the job mailbox they connected. The row and the question name those addresses. Read them first: after a wrong merge they are somebody else's. An address that has an account of its own stays, and so does a job mailbox that stands in Contacts for another customer.

Team tasks, notes and what the team wrote for the tool about another customer stay without this customer: their email goes from every text, and their name from the texts about them and from any other text when nobody else has that name. A list saved in Contacts is never changed, because it may find other people too. The activity log stays without their identity, also the lines from before they were signed in (a wrong password, a reset code).

A call that is still to come is cancelled first, so that it leaves the team's Google Calendar. The answer names the call and says where the button is. Then the deletion waits until the calendar has followed, at most two hours. A call that is over stays in the Google Calendar, and so does one that the calendar could not take out. The message after the deletion says so: delete it there by hand.

What may be somebody else's stays, and the message after the deletion says what: the WhatsApp chat when somebody else gave the same number, what came from an address that somebody who stays uses too (the job mailbox of another customer, or drafts and emails filed under one), a saved list that holds their name or address, and how many texts still hold their full name. Look at those lists and texts, and take the person out by hand where they are meant. When only one name of theirs is known, it stays in texts that are not about them, and the message says that too: "Will" or "Ana" may be anybody. Of somebody who sent STOP on WhatsApp the bare number stays, so that no message ever goes there again. The addresses of the team and of the company are never taken out of texts, and a teammate's log-in stays.

Somebody who is also in Hiring contacts (a work address at an employer) goes from there too. Only the address stays, on the do-not-contact list, because the team's other tools hold it as well and read that list by address. The message says so. The inbox of a company (jobs@...) is the company's, so it stays, without a name and title. `POST /api/agent/contacts` refuses the address of anybody who was deleted or erased and removes an older copy, but takes a company's inbox, again without a name.

"Download my records" in their dashboard holds what belongs to the account and what was sent from its own address, without passwords, tokens or the team's notes. The file has no setting of the tool and no draft. The scores that were in it before are in it (the ATS score of each CV with its missing keywords, the average score of a run, the score of a fit check), and so is the daily limit. The facts for the CV are in it once the team has confirmed them. Two things are not in it, so add them by hand when somebody asks for a copy of everything: what was sent from an address the team merged into theirs, and their WhatsApp chat. A chat is known only by its number, and anybody can type any number on the website: first make sure that the number is theirs.

**Restore (manual, a founder with the Cloudflare login).** First press **Stop all** in Control > HR outreach.

1. Download the export: `npx wrangler r2 object get gradharbour-backups/d1/<date>.ndjson.gz --file backup.ndjson.gz --remote`.
2. Unzip it and turn each line into an `INSERT` into a fresh local D1 made from the `drizzle/` migrations; check it there first.
3. Restore into the live database only with both founders' written OK, after exporting the live database as it is. For a single CV, copy `files/<key>` back to `gradharbour-uploads/<key>` with `wrangler r2 object get` and `put`.

Cloudflare D1 Time Travel also keeps 7 days of database history (`npx wrangler d1 time-travel info gradharbour`).

**Keys.** Each secret has one job, so one leak or rotation does not touch the others:

| Secret | Job |
| --- | --- |
| `GRADHARBOUR_PASSWORD_KEY` | Seals email-account passwords (must differ from the login mail key) |
| `GRADHARBOUR_LOGIN_MAIL_KEY` | Signs calls to the Gmail code sender (`docs/login-mail.gs`) |
| `GRADHARBOUR_RESEND_KEY` | Sends email through Resend (codes, team and alert email) |
| `GRADHARBOUR_BRIDGE_KEY` | Signs the company Gmail bridge (`docs/crm-bridge.gs`) |
| `GRADHARBOUR_PORTAL_VAULT_KEY` (`_OLD`, `_VERSION`) | Seals the log-ins of the customers and the password for new accounts in the vault. How to change it: [PASSWORDS.md](PASSWORDS.md) |
| `GRADHARBOUR_GOOGLE_CLIENT_ID`, `GRADHARBOUR_GOOGLE_CLIENT_SECRET` | The connection of a customer's Gmail (`docs/JOB-MAILBOX.md`) |
| `GRADHARBOUR_JOB_MAILBOX_KEY` | Not needed any more: without it the key comes out of the key of the vault. A value that is set still counts first |
| `GRADHARBOUR_FEED_KEY` | Signs the Contacts scraper feed |
| `GRADHARBOUR_HEALTH_KEY` | Reads `/api/background/health` |
| `GRADHARBOUR_SERVICE_RUN_KEY`, `GRADHARBOUR_SERVICE_GATEWAY_KEY` | The application service runner and gateway |
| `GRADHARBOUR_STAGE_ACCESS_KEY` | The pilot access code |
| `AUTOMATION_SIGNING_SECRET` | Signs automation webhooks |
| `WHATSAPP_APP_SECRET` | Checks WhatsApp webhooks |
| `GRADHARBOUR_CONTACT_KEY` | Two jobs today: the per-network form rate limit and the signed links to move or cancel a booked call (`crm.mjs`). Rotating it ends every open move/cancel link. Splitting it needs a new secret for the links, read first with this one as fallback; not done yet. |

Agent keys (Operations > Team > Keys for ApplyJet) work for 90 days from when they are made (a key made before 17 Dec 2026 counts from that day, so it works until 17 Mar 2027). The owners get an alert 14 days before one ends; revoke it and make a new one, then give the new key to the agent. Automation keys (Zapier, Make) do not expire yet; revoke them when a tool stops being used.

**Password hashing.** Email-account passwords use PBKDF2-SHA256 with 20,000 rounds (`ACCOUNT_PASSWORD_ROUNDS`, `server/account-email.mjs`). Each sign-in already re-seals a password stored with fewer rounds. Raising the number is safe once the site is on Workers Paid; on the Free plan each sign-in has 10 ms of CPU and more rounds would fail sign-ins. Cloudflare allows at most 100,000 rounds.

## Founder digest, spend caps and refund checks

`server/founder-ops.mjs` (audit 16 Dec 2026, items 89, 90 and 94). No new cron: the account is on Workers Free and its 5 crons are used. Everything here runs from the hourly ops cron (`15 * * * *`) or from the request that uses the AI.

**AI spend caps (Operations > Settings > AI spend caps, owners).** Counted per Irish day in `ops_usage` (migration `0040`):

- WhatsApp AI answers: at most 100 a day by default (0 to 2000; 0 turns AI answers off). Only a message the library words do not answer asks Claude, so only those count. Past the limit the chat goes to the team with the reason "Daily AI answer limit reached". The tokens Claude reports are recorded.
- Cloud runs: at most 50 customer runs a day by default (0 to 500; 0 stops new runs), set in Operations > Control > Defaults. A new `find` lease on the agent link starts one customer run (`docs/AGENT-LINK.md`); renewals and other stages do not count. Past the limit the lease is refused with `429` and the reason ("Today's limit of 50 cloud runs is reached, so no new customer run starts until tomorrow (Irish time)..."); `autopilot.py` skips that customer and says why. A run summary may report its cost (`costCents`), which is recorded spend.
- Cloud browser minutes keep their own day limit, `APPLYDESK_BROWSER_MINUTES` (`docs/APPLYDESK-CLOUD.md`). The panel shows today's minutes next to it.

The first refusal of the day opens an amber alert ("WhatsApp AI answers stopped at today's limit of 100", or "Cloud runs stopped at ..."). The hourly self-check emails it with the other alerts and resolves it when the Irish day ends. A change to a cap is in the activity log.

**Founder digest.** One email a day to the owners (`GRADHARBOUR_OWNER_EMAIL`), from the first hourly run from 07:00 Irish time (07:15; 06:15 UTC in summer). It lists the open red and amber alerts; what waits for a person (Apply queue by state, WhatsApp chats waiting, website messages not answered, help messages with no reply, open and overdue tasks, open refund checks, deletion requests, and how many customers stopped a role, paused or withdrew in the last 24 hours); what failed in the last 24 hours (scheduled jobs, Gmail bridge emails, automation runs, server errors); and yesterday's AI and cloud use against the caps. On Mondays a second email, the weekly report for the 7 days before: customers with a live paid service, paid services started, applications sent, employer replies and interviews with their rates, the days until the first reply, offers and noes (each application once, in the week its first one came, by the rule of the customer's own page), refund risk (Application Support periods ending in the next 14 days with no interview invitation yet, and open refund checks), AI and cloud use, recorded spend and cost per customer. Revenue is not recorded on the site yet (payments are not connected), so the report says so.

- Once a day: the run claims the day in `automation_state` (`founder-day:<date>`) before it starts. A run that fails is tried again on the next hours, 3 runs a day in all (QA 17 Dec 2026); Resend's idempotency key and the Gmail bridge's dedupe key keep a retry from sending an email twice. Each run is in `ops_runs` as `founder-digest`; a failed or missing run becomes an alert.
- Sent through Resend (`GRADHARBOUR_RESEND_KEY`), else the company Gmail bridge, like the alert email. It uses 1 Resend email a day (2 on Mondays), inside the room the 50-a-day automation cap leaves on the Resend free plan. With no sender set up, the run is skipped.
- It names no customer: counts and alert titles only. Owners can turn it off in the same Settings panel.

**Interview Guarantee refund checks.** Before the digest, each Application Support period (`customer_services`, service `application-support`, not removed) that ended in the last 14 days is checked once (`automation_state` `refund-check:<id>`). It counts interview invitations received during the period (Irish days) on jobs we applied to on or after the period started, one for each application: an employer update of type interview or an invitation the engine read in the mailbox, by the day the message came, or an application a team member marked interview in the period. It is the rule the customer's page and the reports use (`firstReachSql`, `server/customer-services.mjs`). An offer without an invitation, a job the customer applied to alone, and an invitation the engine misread and the team put back (also when the employer said no later) are not counted. With zero, the first owner gets one task "Refund check", high priority, due on the last day the customer can ask (14 days after the period ends), with the customer's email on the task, the guarantee word for word as on /terms and /refunds, what counts and what does not, and a checklist. An owner checks the employer replies and any invitation the customer told us about, decides, and writes the decision in a comment. The task never moves money and never emails the customer: the customer asks as /refunds says, and an owner refunds by hand.

## Release evidence

Record the build commit, staging URL, job source and vacancy ID, scheduler execution timestamps, PDF hashes, alert delivery count and booking reference. Verify profile access and revocation as separate users. Keep synthetic accounts in staging. Reconcile uncertain sends before changes that would invalidate receipts.

Measure time from the day the service was first turned on to the first recorded application, interview counts by source, and recurring failed attempts in Operations. Cost per active customer needs actual hosting, mail and provider billing data. Publish offers only after confirming the covered services, terms and written prices. Confirm the GitHub footer destination is publicly accessible before adding it. Marketing lists use separate opt-in and unsubscribe controls.

## Launch checklist

Operations > Settings > Launch checklist (owners only, `server/launch.mjs`) lists what the site needs before launch, each item green or red: sign-in, mail, forms, storage, the vault, WhatsApp, company details, the public email and the knowledge library. It says only whether a secret or binding is set, never its value. The four engine switches (submissions, cloud applying, team decides, account access) are shown read-only, and stay off until a founder's written OK. Work the site cannot check (solicitor, licence, prices, payments, Google verification, support@ mail, the job Gmail, the OK for real submissions) is ticked by an owner; each tick keeps who and when and goes in the activity log. "Check again" reloads the list.

## Before public onboarding

- Confirm whether the exact Irish service needs an employment agency licence and how it may lawfully charge. Do not sell candidate-paid placement or advertise interview promises on the pilot site. Evaluate employer-funded recruitment or independently deliverable coaching with an Irish adviser.
- Verify each founder’s permission to perform their operating role, and publish the legal business name and support and privacy contacts. Finalise privacy terms, data retention, hosting and processor terms, and customer rights procedures.
- Establish an individual account for each founder, a company mailbox with delegated access, and an approved AI environment. Configure credentials only through the appropriate secret or connector setup.
- Verify customer sign-in, permissions, private storage and deletion in the hosted environment before expanding customer onboarding.
- If paid services are later approved, define scope, price, cancellation, refunds and evidence before taking payment. A refund policy does not change whether payment is allowed.
