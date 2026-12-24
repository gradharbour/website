# Team work: who does what, on every screen the same
Addition to `design.md`, which left out "a responsible person" because nobody had asked. Code and line numbers: main `dd9213b`. Checked against part 3 as it stands in its folder (its `0048_engine_link.sql`, with more columns than `design.md` shows).

Each customer gets one lead. Each piece of work may have a person of its own; without one it belongs to the lead, and without a lead to the shared list. This is worked out each time a screen asks and is never copied, so a new role is with the right person the moment it exists and all screens give the same answer.
## 1. The work, and a normal day
### 1.1 Before and after (presses counted in the code, not timed)
| Job | Today | After |
|---|---|---|
| See everything I have to do | Five places: Apply queue, Messages (three lists), Tasks with the filter "Assigned to", WhatsApp, Today. About 7 presses. Roles and messages have no person, so "mine" can not be seen | 0 presses: My work is the first page |
| Go from a finished role to my next one | Back to the list, find the next one, open it | 1 press: "Next" (5.3) |
| Give 12 roles to a teammate | Not possible. The way round is 12 tasks: 5 presses and one email each | Tick the customer's roles, "Give to", the name: 3 presses, no email |
| New work of a customer reaches the right person | Somebody tells them | By itself |
| See who has too much | Not possible | Team view, one column for each teammate |
| Somebody goes on holiday | Tell everybody, move tasks one by one | Two dates and one name, once. It comes back by itself |
### 1.2 The work items
"Role" is an application to prepare or send. Late, today and later: section 3.3.

| Kind | Lives in | Own person | Who may do it | Open | Done today |
|---|---|---|---|---|---|
| Role | `applydesk_queue` | new `assignee_email` | owner, admin (`ops`) | ready-to-decide, ready-to-apply, needs-person | applications recorded today, by `applications.recorded_by` (new) |
| Customer message | `support_messages` | new `assignee_email` | owner, admin | no answer yet | answers today (`support_replies.actor_email`) |
| Website message | `public_enquiries` | new `assignee_email` | everybody (`bookings`) | new, not spam | answered today (`replied_by`) |
| Call or 1-on-1 | `intro_calls` | new `assignee_email` | owner, admin (saving the outcome is `ops` today) | booked, from 14 days back (outcome missing) to 7 days ahead | not counted |
| WhatsApp chat | `wa_chats` | `assigned_to`, exists | everybody | waiting for a person, or with a person | not counted |
| Task | `staff_tasks` | `assignee_email`, exists | everybody their own, `tasks-all` every task | not done | `done_at` today |
| Follow-up | `applications.follow_up_on` | none, always the lead | owner, admin | day reached, status submitted or interview | not counted |
| Email to approve | `mail_drafts` | none, always the lead | owner, admin | state draft | not counted |
| Service work (CV, LinkedIn, letter, interview) | `service_deliverables` | none, always the lead | owner, admin | in progress | not counted |
- The last three are never given one by one. Whoever wants to hand one over makes a task of it, as today.
- **The same work shows once.** A task the software made for a role that needs a person is left out (`applydesk_queue.task_id`): the role stands for it. The software's task "Follow up: <company>" after 7 days (`applydesk-autopilot.mjs:1327`) is no longer made when the application has a follow-up day; the follow-up stands for it.
- **A role that is over is not work.** Old rows can still be open in the queue although the role was declined, withdrawn or its job closed; the Apply queue already blocks them. They leave all counts and lists here and stand only in the grey line "wait or are over".
### 1.3 What stays as it is
- **The take of 2 hours** (`TAKE_MS`, `taken_by`, `taken_at`). It says "I have this form open now". The person says "this is mine to finish". Two facts, two columns.
- Every gate before an application: advert seen open within 24 hours, CV there, proof, person who holds the role. Giving a role decides nothing and approves nothing.
- "Owner" in Contacts (`crm_people.owner_email`, also companies and deals) stays the sales contact. It is not the lead: a person there need not be a customer, and merges change it.
- "Owner of the queue" (design, Settings > Defaults) stays. It is who hears about work that nobody has. It is not a lead of anybody.
- WhatsApp keeps its own route with its version. Projects keep their owner. The customer sees no name of a lead anywhere, not on the page and not in the data export.
## 2. The data
### 2.1 `drizzle/0049_team_work.sql`
**The number.** `design.md` gives 0049 to `jobs_to_lists` (part 7). This part is merged before part 7, so it takes 0049 (journal idx 46) and part 7 renames its file to `0050_jobs_to_lists.sql` (idx 47). They touch no common table; both orders were run after the real 0048. Between the statements stands `--> statement-breakpoint`.
```sql
ALTER TABLE candidates ADD COLUMN lead_email TEXT; -- the teammate responsible for this customer, empty for nobody
CREATE INDEX candidates_lead ON candidates (lead_email) WHERE lead_email IS NOT NULL;
ALTER TABLE applydesk_queue ADD COLUMN assignee_email TEXT; -- the role's own person, empty: the lead of its customer
ALTER TABLE applydesk_queue ADD COLUMN due_on TEXT; -- the day the role should be finished (Irish date), empty: counted from state_at
CREATE INDEX applydesk_queue_person ON applydesk_queue (assignee_email, state) WHERE assignee_email IS NOT NULL;
CREATE INDEX applydesk_queue_taken ON applydesk_queue (taken_by) WHERE taken_by IS NOT NULL;
ALTER TABLE applications ADD COLUMN recorded_by TEXT; -- the teammate who recorded it, empty for the customer, the software and older rows
CREATE INDEX applications_follow_up ON applications (follow_up_on) WHERE follow_up_on IS NOT NULL;
ALTER TABLE support_messages ADD COLUMN assignee_email TEXT; -- own person of a customer's message
CREATE INDEX support_messages_open ON support_messages (created_at) WHERE replied_at IS NULL;
CREATE INDEX support_replies_created ON support_replies (created_at);
ALTER TABLE public_enquiries ADD COLUMN assignee_email TEXT; -- own person of a website message
ALTER TABLE intro_calls ADD COLUMN assignee_email TEXT; -- who holds the call
CREATE INDEX staff_tasks_done ON staff_tasks (done_at) WHERE done_at IS NOT NULL;
-- What one teammate set. No row: the values for everybody. Owners have no row in booking_access, so this is a table of its own.
CREATE TABLE staff_people (
  email TEXT PRIMARY KEY NOT NULL CHECK (length(email) <= 254), -- whose values
  away_from TEXT, away_until TEXT, -- first and last day away (Irish dates), both or none
  cover_email TEXT, -- who does the work meanwhile, empty: the lead, else the shared list
  daily_limit INTEGER CHECK (daily_limit IS NULL OR daily_limit BETWEEN 0 AND 100), -- roles a day, empty: as everybody, 0: no limit
  daily_mail INTEGER CHECK (daily_mail IS NULL OR daily_mail IN (0, 1)), -- the morning email, empty: as everybody
  version INTEGER NOT NULL DEFAULT 1, updated_by TEXT NOT NULL, updated_at TEXT NOT NULL, -- version: plus one at each change
  CHECK ((away_from IS NULL) = (away_until IS NULL) AND (away_from IS NULL OR away_from <= away_until))
) WITHOUT ROWID;
```
- **One place says who.** `workPerson(own, lead, kind)` in the new `server/team-work.mjs` decides it for every route; no screen works it out by itself. The SQL of the lists follows the same rule. Test: of 1,400 open roles, with one teammate covered and one away without cover, each stood in exactly one place (one person or the shared list), and SQL and function agreed on all.
- **The own person is never the lead.** Giving an item to its customer's lead stores "empty", and a new lead empties the open roles, customer messages and calls that were already theirs (three updates in the batch of `leads`: `SET assignee_email=NULL WHERE candidate_id IN (<the customers>) AND assignee_email=<the customer's lead>`). Website messages and tasks keep theirs. So the work of a lead always moves with the customer, and "given on purpose to somebody else" is exactly what the column says.
- `recorded_by` is set in one place, the INSERT of `recordApplication` (`staff.mjs:316`), when the user is a person and not an agent. `applydesk-autopilot.mjs:560` calls the same function. The two INSERTs in `agents.mjs` (345, 406) leave it empty.
- **Deletion, export, backup.** All new columns go with their rows; `staff_people` holds no customer. The deletion list needs no change. The export names its columns and does not name these. The backup takes new tables by itself.
### 2.2 The questions to the database
Each answer is **two calls** after the log-in: (1) one batch: team, `staff_people`, settings, and who may be worked for; (2) one batch with all lists. For (1), `applydeskEligibleFor` gets the choice "all customers" beside a list of ids, and reads only `json_extract(profile_json,'$.visaExpiry')` (guarded by `json_valid`): today it reads the whole profile, 770 KB for 200 customers of 3.6 KB each, about 2.5 of the 10 ms. The customers it allows go into the lists as JSON (`?8`), so paused ones are sorted out **before** a limit cuts the list. Rows of customers who are being deleted are dropped in JS. `crmTeam` (`crm.mjs:97`) is split into its read and its rule, so its read joins the batch.
```sql
-- My roles. ?1 whose work I do today (me, and who I cover) as JSON, ?2 me, ?3 today, ?4 and ?5 the moments before which a role without a due day is due today or late,
-- ?6 start of a take that still runs, ?7 everybody whose work somebody does today, as JSON, ?8 the customers who may be worked for, as JSON
SELECT q.match_id AS id, <names, state, own, lead, take>, CASE WHEN q.due_on IS NOT NULL THEN (q.due_on<=?3)+(q.due_on<?3) ELSE (q.state_at<?4)+(q.state_at<?5) END AS hot,
  (m.decision='declined' OR m.withdrawn_at IS NOT NULL OR m.closed_at IS NOT NULL) OR q.candidate_id NOT IN (SELECT value FROM json_each(?8)) AS stopped
FROM (SELECT match_id FROM applydesk_queue WHERE assignee_email IN (SELECT value FROM json_each(?1)) AND state IN (<open>)
  UNION SELECT o.match_id FROM candidates l CROSS JOIN applydesk_queue o ON o.candidate_id=l.id AND o.state IN (<open>) AND (o.assignee_email IS NULL OR o.assignee_email NOT IN (SELECT value FROM json_each(?7))) WHERE l.lead_email IN (SELECT value FROM json_each(?1))
  UNION SELECT match_id FROM applydesk_queue WHERE taken_by=?2 AND taken_at>?6 AND state IN (<open>)) mine
CROSS JOIN applydesk_queue q ON q.match_id=mine.match_id <matches, candidates, profile by their keys>
ORDER BY stopped, hot DESC, q.state<>'needs-person', COALESCE(q.due_on,q.state_at), q.match_id LIMIT 1000;
-- Give roles. ?1 [{"id","was","to","due"}]. The plus sign makes SQLite look up each role by its key
UPDATE applydesk_queue SET assignee_email=NULLIF(j.value->>'to',(SELECT c.lead_email FROM candidates c WHERE c.id=applydesk_queue.candidate_id)),
  due_on=CASE WHEN json_type(j.value,'$.due') IS NULL THEN due_on ELSE j.value->>'due' END FROM json_each(?1) j
WHERE applydesk_queue.match_id=j.value->>'id' AND +applydesk_queue.state IN (<open>) AND applydesk_queue.assignee_email IS (j.value->>'was')
  AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id=applydesk_queue.candidate_id) RETURNING match_id, candidate_id, assignee_email, due_on;
```
- The log is written by one `INSERT INTO staff_activity .. SELECT .. GROUP BY q.candidate_id` with the same conditions, **directly before** the update in the same batch, so it names exactly what changes (tested: 480 roles changed, 480 in the log, 196 lines). `tracking_id` is unique: send NULL, the trigger fills it.
- The other lists have the same shape. `CROSS JOIN` where the order of the tables matters (follow-ups: 1,900 rows in place of 7,700), and a plus before `spam_status`, before `status` of tasks done today, and before the name in `GROUP BY` of the "done" counts, else SQLite picks an index that reads all old rows.
- The queries, the test and the measuring were run in a temporary folder on a developer’s computer. They become the tests of part A.

**Measured.** 10 teammates, 200 customers, 20,000 roles of which 1,400 open, 12,400 applications, 4,000 customer messages, 2,350 tasks, 45 + 3 migrations, limits of `scripts/d1-limits.mjs`. Rows are those that D1's own engine reports (Miniflare, on this PC only).

| Answer | Calls | Rows read | Other |
|---|---|---|---|
| My work with a colleague's cover, 288 open roles | 2 | 8,700 | 0.7 ms to read and write the roles in JS |
| Shared list | 2 | 7,900 | |
| One customer again, all kinds, after a change | 2 | about 400 | |
| Items without a customer again (`?kinds=`) | 2 | 1,300 | |
| Team view | 2 | 18,100 | 0.6 ms to add up, 16 KB |
| Give 500 roles | 2, or 3 when some are refused | 3,000 (and the log) | about 950 rows written, 38 KB sent |
| New lead for 200 customers | 2 or 3 | 9,900 | about 500 written |

A day at that size, guessed: each person reads the whole list 10 times, 100 single customers, 20 times the items without customer and 5 times the shared list; Team view 20 times. That is about 2.3 million rows of the 5 million a day. **The list must not be read whole every 10 minutes:** that alone would be 4.2 million.
## 3. The rules
### 3.1 Who has an item
(1) Its own person, or who covers for that person today. (2) Else the lead of its customer, or who covers for the lead today. (3) Else the shared list. There it says why: "No lead", "Anna is away", "Anna left the team".

**"Can act today"** = still on the team, the role allows this kind, and is not away. Cover goes one step only: when the cover can not act either, the next line of the list counts. Weekends move nothing: a Saturday is not "away".

| New | Belongs to |
|---|---|
| Role, from the tool, from Jobs found or by hand | The lead |
| Customer message, email to approve, service work, follow-up | The lead |
| Website message | The lead when the email address belongs to a customer, else the shared list |
| Call | The lead when it is a customer's session, else the shared list |
| WhatsApp chat | Shared list until somebody takes it, as today. Also when its person left, or is away without cover |
| Task made by a person | Who was chosen; nobody chosen and about a customer: the lead |
| Task made by the software (`applydesk-autopilot.mjs:822, 943, 1196`) | About a customer with a lead: no own person, so it is the lead's and moves with the customer. Else the "Owner of the queue", as today. `candidate_id` and `match_id` (0048) are filled |
### 3.2 When something changes
| Case | What happens |
|---|---|
| Lead changes | Work without an own person moves at once. Work given to somebody else on purpose stays there. |
| Away begins or ends | Nothing is written. The work shows with the cover, else with the lead or on the shared list, and is back on the first day after |
| Access is removed | The question names the numbers ("8 customers, 23 open items") and has a dropdown "Give them to". The same request does both (`PUT /api/staff/access` with `giveTo`). Without a choice all shows on the shared list and in Team view under "Without a person" |
| Admin becomes Bookings | The same for customers, roles, customer messages and calls. Website messages, chats and tasks stay |
| Customer paused or ended | Their roles leave the counts, can not be given or shared out, and stand in the grey line. The lead stays. Messages stay, as today. While a customer is being deleted their roles show nowhere |
| Role is sent | It leaves the list; `recorded_by` says who sent it. The follow-up and the employer's answer belong to the lead, also when a cover sent it |
### 3.3 Order and dates
- **Late** is past its day, **today** is due today, the rest is **later**. A role is due on its due day, else one working day after it reached its step (setting). A message is due one working day after it came (setting; the site promises two). A task has its own day, a call its time. A chat is always "today".
- A working day is not Saturday, not Sunday (setting) and not an Irish public holiday (`irishPublicHolidays`, `funnel.mjs:139`, exists).
- **Two moments, one function** `workDays(today, days)`: "late before" is the first Irish day whose due day is today or after, "today before" the first whose due day is after today, both as midnight in Dublin in UTC. Examples with one day: Thursday 24 December: late before Wednesday 23, today before Thursday 24. Tuesday 29 December (25 and 28 are holidays): late before Thursday 24, today before Tuesday 29.
- Order in My work: calls that begin within the hour, late, today, later. Inside each group the roles of one customer stand together under the customer's name, because their CV and accounts are open anyway; the customer with the most urgent role first ("needs a person" first, then the oldest).
### 3.4 Giving, taking, limits
- **Giving never touches a running take** (tested). The row says "Ben has it open until 14:10". When the take ends the role is with its new person. Taking does not change the person.
- Anybody with the right may still take any free role, also one of Anna. The row says "Anna's role" so it is no accident. What I hold but do not own stands in my list too, so nothing is left open and forgotten.
- **The daily limit** counts roles. For today: sent today, plus late, plus due today. For another day: due on that day. Sharing out stops at it. Choosing a name by hand is never refused; the menu shows "10 of 10 today". New work of a lead stays with the lead above the limit, and Team view marks the column "4 over the limit" with a button to share these out.
### 3.5 Sharing out
1. Choose what: customers without a lead (offered first when there are any, because it lasts), the shared list, one person's roles, or ticked roles. Choose who: all who can act that day, less those you untick. For roles choose the day.
2. The roles of one customer stay together. The customer with the most roles goes first, to the person with the fewest open who has room for all of them; equal numbers go by the alphabet. A customer is split only when nobody has room for all. Roles that are taken now, and those that wait or are over, are left out. At most 500 at a time.
3. The preview shows a line for each person, "Ben 14, then 31 open", and what is left. Nothing is written.
4. "Share out" sends the same choice with the preview's `plan`, a checksum over the sorted pairs of item and new person. The server works it out again; other pairs: 409 with a new preview. So a task done meanwhile by somebody does not stop it. The same input gives the same result (tested).
5. "Undo" stands in the message for 10 minutes while the page is open. It puts back only what nobody changed since, and says "11 back, 3 were changed since".
### 3.6 Two people at once
Each item is sent with the own person the screen showed (`was`). The database changes it only when that is still so. Tested: the second of two requests changes nothing and gets "This one is with Cara now." The rest of a bulk change is still saved. The same id twice in one request is refused with 422 (else the last one wins in silence).
### 3.7 What a person is told
- The number on the tab My work: late plus today, red when something is late.

| Email | To | When |
|---|---|---|
| "You have 9 things for today: 6 roles, 2 messages, 1 call at 14:00. 3 are late." and the link. No customer's name | Each person, own switch | Once, on working days when not away, only when something is late or due |
| "2 roles need a person now" (exists, `applydeskNeedsDigest`, `:1571`) | Who has the role; roles nobody has: the "Owner of the queue", who gets all of them today | At most one an hour for each person. It stays, because a code runs out in minutes |
| The reminder every 4 hours (part 3) | The "Owner of the queue", only about roles nobody has | As part 3 builds it. A role with a person is red in My work and in the morning email instead |

The emails for each single thing end: `task-assigned` (`crm-tasks.mjs:84`) and "a chat was given to you" (`whatsapp.mjs:498`, which does not look at the switch today). Both obey `tasks.assignMail`, whose default becomes off. The alert that a visitor waits for a person on WhatsApp is not an assignment and stays.
## 4. The routes
All in `server/team-work.mjs`. Rights are added to `staffNeed` (`server/staff.mjs:28`); the handler checks each kind again. Answers hold emails of teammates, never of customers.

| Route | Right | For |
|---|---|---|
| `GET /api/staff/work` | `tasks` (all roles) | My work. `?person=shared` the shared list. `?person=<email>` a colleague's: `tasks-all`. `?customers=c_1,c_2` (up to 20) only these customers again. `?kinds=website,call,chat,task` only these kinds again |
| `GET /api/staff/work/team` | `tasks-all` | Team view, and the names in the Give menu |
| `POST /api/staff/work/assign` | `tasks`; to others: `tasks-all` | Give, give back, due day, undo |
| `POST /api/staff/work/share` | `tasks-all` | Preview and share out |
| `POST /api/staff/work/leads` | `ops` | Lead for 1 to 200 customers |
| `GET`, `PATCH /api/staff/work/people/<email>` | `tasks` for the own row, `settings` for others and for the limit | A teammate's settings |
| `GET`, `PATCH /api/staff/work/settings` | `tasks`, `settings` | Values for everybody |

A person with the role "bookings" may take a website message or put their own back with these routes, and nothing else. Tasks one at a time keep `PATCH /api/staff/tasks/:id`, chats keep `POST /api/staff/whatsapp/..`.
```
GET /api/staff/work
{"today":"2026-12-24","me":{"email":"anna@example.com","away":null,"covers":["cara@example.com"],"limit":10,"rolesToday":7},
 "counts":{"late":3,"today":9,"open":31,"stopped":4,"done":5},"more":[],
 "items":[{"kind":"role","id":"m_9","customer":{"id":"c_1","name":"A. Example"},"title":"Data Analyst at Example Ltd","step":"needs-person","reason":"captcha",
   "due":"2026-12-24","when":"today","own":null,"why":"lead","held":{"by":"ben@example.com","until":"2026-12-24T14:10:00Z"}}]}
   when: late, today or later. why: own, lead, cover, held (in my hands but somebody else's) or shared. At most 300 roles are sent; counts are of all; more names the kinds that were cut
GET /api/staff/work/team
{"today":"..","people":[{"email":"ben@example.com","role":"admin","away":{"until":"2027-01-02","cover":"anna@example.com"},"limit":10,"customers":22,
   "open":41,"late":3,"today":9,"done":6,"rolesToday":8,"kinds":{"role":31,"support":4,"task":5,"call":1},
   "groups":[{"customer":{"id":"c_1","name":"A. Example"},"roles":6,"late":2,"today":1,"why":"lead"}]}],
 "none":{"open":14,"late":2,"customers":9,"kinds":{..},"groups":[..]}}

POST /api/staff/work/assign
{"items":[{"kind":"role","id":"m_9","was":null,"to":"ben@example.com","due":"2026-12-29"}]}        1 to 500; kind role, support, website, call or task
   to null: back to the lead or the shared list. due left out: stays. due null: cleared. due only for role and task
{"changed":[{"kind":"role","id":"m_9","own":"ben@example.com","person":"ben@example.com","due":"2026-12-29"}],"refused":[{"kind":"role","id":"m_4","now":"cara@example.com","why":"This one is with Cara now."}],
 "undo":[{"kind":"role","id":"m_9","was":"ben@example.com","to":null,"due":null}]}                 undo is sent back to the same route

POST /api/staff/work/share
{"preview":true,"what":"roles","from":"shared","people":["anna@example.com","ben@example.com"],"due":"2026-12-29"}      from: shared, an email, or a list of role ids. what: roles or customers
{"plan":"9f31c2","people":[{"email":"ben@example.com","gets":14,"open":31}],"left":3,"why":["Anna reached 10 for that day"]}
{"preview":false,"plan":"9f31c2", .. the same choice}     answer as assign (roles) or leads (customers); 409 with a new preview when it no longer fits
POST /api/staff/work/leads    {"customers":[{"id":"c_1","was":null}],"to":"anna@example.com"}    answer {"changed":[..],"refused":[..],"undo":[..]}
PATCH /api/staff/work/people/ben@example.com    {"version":3,"awayFrom":"2026-12-28","awayUntil":"2027-01-02","cover":"anna@example.com"}    answer the row; 409 with the newer row
```
Refused with 422: a lead or a role for somebody who may not open customers, a cover that is the person themselves, a day in the past. A customer who is being deleted answers 404, a paused one is in `refused`. `assign` and `leads` read a body of up to 128 KB (`readJson` stops at 8 KB when nothing is said).
## 5. The screens
The look is that of `BUILD.md`: one blue button for each panel, labels above boxes, glass only on what floats. New: `dist/staff-my-work.js`, `staff-give.js` (the menu), `staff-work.css`, `staff-team-work.js`, `staff-work-settings.js`. Names show as the part before the @, as in Tasks.
### 5.1 My work, 1280
```
My work   Thursday 24 December                    [ My work | Team ]   10:42   [ Refresh ]
3 late · 6 today · 22 later · 5 done today        7 of 10 roles for today      [ All | Roles | Messages | Calls | Tasks ]
----------------------------------------------------------------------------------------------------------------
[ ] 11:00  Call      Intro call with C. Visitor, in 18 minutes                                 [ Join ]     ...
LATE
    A. Example, 2 roles                                                                        Open customer
[ ] Data Analyst at Example Ltd         Needs a person: CAPTCHA    due 22 Dec                  [ Open ]     ...
[ ] BI Analyst at Sample Bank           Ready to apply   Ben has it open until 14:10                        ...
[ ] Message   B. Sample       "When will you apply to ..."                                 2 days     [ Answer ]   ...
TODAY
[ ] Planner at Sample Homes             B. Sample        To decide                              [ Decide ]   ...
[ ] Task      Call the college about the letter                High                                   [ Done ]     ...
LATER  22                                                                                             Show
4 roles wait or are over                                                                              Open in the queue
Shared list, work nobody has                                                                          Show
+-- 3 chosen ------------------- [ Give to v ]  [ Due day v ]  [ Give back ]  [ x ] --+   (floats, glass, only when something is ticked)
```
- The button on a line opens the place where the work is done. Open and Decide go to `#apply-queue?match=<id>` with the pack. **My work never takes a role by itself:** the queue asks "Still open?" when nobody saw the advert in the last 24 hours, and a take before that answers 409.
- A call whose time has passed has "Showed up" and "No-show" on its line, as Overview has today (`PATCH /api/staff/intro-calls/:id`).
- "..." has Give to, Due day, Give back, Open customer. A person with "bookings" sees "Take it" and "Put it back" only.
- "Shared list" is read when it is opened, and is open by itself when the own list is empty. Each line there says why it is there and has "Give to me".
- Covering a colleague shows a line "You cover Cara until 2 January" and a small "Cara's" on her items. Being away shows "You are away until ... Ben covers" with "I am back".
### 5.2 My work, 390
```
My work                    [ My | Team ]
3 late · 6 today · 22 later
[ All            v ]          7 of 10 roles
LATE
A. Example, 2 roles
| Data Analyst at Example Ltd        ... |
| Needs a person · due 22 Dec   [ Open ] |
Shared list                         Show
```
Ticks appear after "Select" in "..."; the bar of chosen lines stands above the tab bar. No sideways scroll, 44 px targets.
### 5.3 From one role to the next
My work leaves the order of its roles in `sessionStorage`. After a role is sent, closed, decided or handed on, the Apply queue shows a line "Sent. Next: BI Analyst, A. Example [ Next ]" with the first role of that order which is still open and which nobody else holds; the last one says "That was the last one for today" with a link back. Without it a person with 40 roles goes back to the list 40 times.
### 5.4 Team view
```
Team    3 people in · 1 away · 14 without a person                [ My work | Team ]      [ Share out ]
+ Without a person  + Anna              + Ben               + Cara, away to 2 Jan +
| 14 open · 2 late  | 31 open · 3 late  | 41 open · 3 late  | Anna covers         |
| Roles 9 Calls 1   | 9 today · 5 done  | 9 today · 6 done  | 12 items            |
| Website 4         | 7 of 10 roles     | 14 of 10 [ Share 4 out ] |              |
|| D. Person       ||| A. Example      ||| B. Sample       ||                     |
|| 6 roles, 2 late ||| 6 roles, 1 late ||| 4 roles         ||                     |
|| Move to v       ||| Move to v       ||| Move to v       ||                     |
| Show all 5        | Show all 18       | Show all 14       |                     |
```
- Columns stand in the order of the alphabet, "Without a person" first. There is no score, no best or worst, and no colour for "few done".
- A card is one customer with that person's open roles, late ones first, five for each column. The name of a column opens that person's list as in 5.1.
- Moving a card, by dragging or with "Move to", asks one thing in a small menu: "These 6 roles" or "The customer for good" (the lead). Onto "Without a person" it can only be the second: no lead. Escape puts the card back.
- More than four columns scroll inside the row, not the page. On a phone it is one column with a dropdown for the person, without dragging.
### 5.5 The Give menu, the same everywhere
`pick` from part 1, with a search from 8 names. Lines: "Lead: Anna, 31 open, 7 of 10", then the others by the fewest open ("Ben, 41 open, 14 of 10", "Cara, away: Anna covers"), last "Nobody (back to the lead)". People who may not do this kind are not listed. Beside it "Due day": No change, Today, Next working day, Choose.

| Screen | What it gets |
|---|---|
| Apply queue | Filter "Whose": Everybody, Mine, Without a person, each name (kept on this device). The person in the row, "Anna" or "Anna (lead)". Give to and Due day in "More" and in the bar of ticked roles of part 6. "Next" |
| Customers | Column and filter "Lead", ticks, "Lead" for many, "Share out" for customers without one. The customer window, tab Overview: "Lead [ Anna v ]", under it "6 open roles, 2 are with Ben" |
| Control | Column "Lead" in the grid, filter, and "Lead" in the bulk bar. Not in the settings sheet, because it is not a setting of the tool |
| Jobs applied | The person beside the step while the role is open, Give to in its menu |
| Tasks | Give to for several ticked tasks. "Anna (lead)" on a task without an own person. One task keeps its sheet |
| Messages | The person on each line of Website and Support, "Mine" as a filter, Give to in the menu. Emails to approve show the lead |
### 5.6 A teammate's settings, in Team access
Each member's row gets "Work", which opens a sheet. The own sheet also opens from "..." on My work, because "bookings" can not open the Team tab.
Four fields: Away from and until (two dates), Covered by (dropdown of who may do the same work), Roles a day (dropdown: as everybody, 5, 8, 10, 12, 15, 20, 25, 30, no limit; only an owner changes it), Morning email (dropdown: as everybody, on, off). One button "Save".
### 5.7 What happens to Today: one list of things to do, not three
- **My work is the first page for every role** (the first visible `.s-view` in `staff.html`). Today keeps its address `#today` and is called **Overview**: numbers, who is behind on their plan, calls of the next 7 days, log.
- "What to do first" leaves Overview (`staff-command.js`, `toDo` and `firstCard`), and the fold "Today" leaves Customers (`#founder-actions`, `staff.html:106`, `staff-customers.js:75`): both are a second home for the same work. The answer of `/api/staff/progress` keeps its `actions`.
- What belongs to the firm and not to a person (the engine needs attention, new leads, renewals, quotes, no-shows) stays on Overview as a card "For the firm", each line with "Make a task".
- The red count on Apply queue, Messages and Tasks stays: it counts for everybody, My work counts for me.
### 5.8 Keyboard, and "bookings"
- Up and Down move between lines, Enter opens, Space ticks, G opens Give to, Escape closes a menu, then clears the ticks, and the focus goes back to where it was. Letters count only while the focus is in the list. Each drag has "Move to". A move is read out: "A. Example, 6 roles, now with Ben".
- A person with "bookings" sees My work with website messages, WhatsApp chats and own tasks, the shared list of the first two, and their own settings. No roles, customers, calls, Team view or names of leads. The server leaves these out; it is not only hidden.
## 6. Staying in step
One log line for each customer (roles, leads) or item, in the same batch as the change. No teammate's name stands in the text, because the customer's export carries it (`application-admin.mjs:66`); who got it is in `details`. Giving back uses the same text.
- The texts, one constant `WORK_ACTIONS`. Subject is the customer: "Roles given to a teammate", "Responsible teammate changed". Subject is the item: "Customer message given to a teammate", and the same for "Website message", "Call", "Task" and "WhatsApp chat" (in place of "Gave a WhatsApp chat to <email>", `whatsapp.mjs:473`; `check-whatsapp.mjs:367` pins the old text). Subject is an email or `work`: "Work of a teammate given on" (access removed), "Work settings of a teammate changed", "Team work settings changed".
- `server/live.mjs` (design 6.4) gets one new area, `work`, open to all roles; "bookings" gets only lines of website messages, chats, tasks and settings. The line holds ids only.
- **These lines are for the team only.** Two places must leave them out (`action NOT IN WORK_ACTIONS`): the number a customer's page asks for (`live.mjs`), else it reloads for nothing; and the list `changed` in the answer to a beat (`server/engine-link.mjs`, part 3), else the tool reads 200 customers again after one share-out.

| Open screen | On `gh:changed` |
|---|---|
| My work | Areas work, queue, messages, tasks: a line with a customer reads that customer again (`?customers=`), one without reads its kind (`?kinds=`). The whole list only when `all` is true, on Refresh, on an own away or access change, or when it is older than 60 minutes |
| Team view | A line "Changed 2 minutes ago, Refresh". It reads itself when opened and older than 10 minutes, and after an own change |
| Apply queue, Customers, Control, Messages, Tasks, customer window | Area work: the named row only, as design 6.4 says for the other areas |

An own change is applied from its own answer. So a role given by Anna is in Ben's list after 15 seconds at most while he works, 60 when he only looks. Nothing is redrawn under a finger.
## 7. Settings
`crm_settings`, key `work`, own route, version `updated_at`; it does not join `CRM_SETTING_KEYS`. Settings gets a row "Team work". A founder changes them; a person's own value wins where the last column says yes.

| Setting | Choices | Default | Own value |
|---|---|---|---|
| A role is due after | Same day, 1, 2 or 3 working days | 1 | |
| A message is due after | Same day, 1 or 2 working days | 1 | |
| Days off, for everybody | Seven ticks, not all seven | Saturday, Sunday | |
| Roles a day | No limit, 5 to 30 | No limit | Yes |
| Morning email, and at | Switch; 08:00, 09:00 or 10:00 Irish time (sent at a quarter past) | On, 08:00 | Yes, on or off |
| Email when a role needs a person now | Switch | On | |
| Also an email for each task or chat given | Switch, the one that exists (`tasks.assignMail`) | Off | |

With no lead and nobody given anything, every item is on the shared list and all other screens work as today. So nothing breaks on the day of the release.
## 8. What happens by itself
| What | How | Cost | Switch |
|---|---|---|---|
| New work is with the lead; late work rises; work of somebody away moves and comes back | Worked out when asked | No write, no step in the 5-minute check, which is full | None needed: no lead or no dates, no effect |
| "Needs a person now" goes to the right person | The query of the digest also reads own person and lead; two keys for each person in `automation_state`; at most three emails in one pass, the rest five minutes later | Two reads more in each pass | Section 7 |
| The morning email | A step in the hourly run (minute 15, `opsHourly`), after the founder run. One read of the counts of Team view for all; one key a day and person stops a second one; three tries. Sent as `founderSend` does | One Team view, one email for each person | Section 7 |

Sharing out never happens by itself. A person presses it.
## 9. Building it
Three pull requests. Order of the whole: {1, 3, 4}, {2, 6}, **{5, 7, A}, B, {8, C}**, 9.

| | **A. Data and server** (M) | **B. My work, giving, leads** (L) | **C. Team view, sharing out, settings** (M) |
|---|---|---|---|
| After | 2, 3 and 6 | A, 5, 6 and 7 | B |
| Beside | 5 (no common file), 7 (only `drizzle/meta/_journal.json` and `docs/DATA-MODEL.md`: A is merged first, 7 becomes 0050) | Nothing | 8 (no common file) |
| Files | `drizzle/0049_team_work.sql`, journal; `server/` team-work (new), build, staff (rights, routes, `recorded_by`, removing access), applydesk-autopilot (eligibility, person in the row, tasks, follow-up task, digest, reminder), crm-tasks, whatsapp, live, engine-link (one condition), ops-alerts (email step), customer-services (lead in the list); `docs/` DATA-MODEL, OPERATIONS | `dist/` staff-my-work, staff-give, staff-work.css (new), staff.html (also the empty places for C), staff.js, staff-command, staff-apply-queue, staff-customers, staff-control, staff-customer-overview, staff-customer-jobs, staff-tasks, staff-inbox, staff-crm, staff-support, staff-mail-drafts; `server/` engine-staff (lead in the grid), crm (default of `assignMail`), team-work (the switch `WORK_MAIL`) | `dist/` staff-team-work, staff-work-settings (new), staff-work.css, staff-my-work (the switch to Team), staff.js (button "Work", "Give them to"), staff-customers ("Share out"), staff-settings |
| Seen by the team | Nothing. `WORK_MAIL` is false, all emails stay as they are | Sections 5.1 to 5.3, 5.5, 5.7, 5.8, and the change of the emails, because their links need My work | 5.4, 5.6, section 7. Until then My work and Give to work with the defaults |
| Tests | New `check-team-work`: section 3 case by case with two customers and four people; each open item in exactly one place; two at once; preview equals result; undo; days with a weekend and a holiday; paused customers never push work out of the list; "bookings" gets no role, customer or lead by any route; a take is the same before and after; 2 calls for My work at 200 customers; a beat and a customer's number do not move after giving. Also staff-roles, free-plan-limits, customer-isolation, applydesk-autopilot, engine-link, crm, whatsapp, application-service (export without a lead) | New `check-my-work` in a real browser: 1280 and 390, keyboard only, "Next" through three roles, a role whose advert nobody checked, one person's change in the other's open page. Also command-centre (tabs), desk-screens, applydesk-queue-page, customer-window, staff-keyboard, module-urls, team-only, crm (`:137`, the new default) | New `check-team-view`: dragging and "Move to" give the same, 409 with a new preview, own and others' settings by role. Also staff-settings (`:290-307`), staff-roles |
| Founder's written OK | **Yes, access.** New rights lines, and a step when access is removed. Nobody can see more than today | No | No |

New server names begin with `work`; no name of today clashes (all server files share one scope after the build). Going back is one `wrangler rollback`: the columns stay and the old Worker does not read them.
## 10. Left out, and questions
**Left out on purpose:** chat, comments on a role, time tracking, points and rankings; several leads or deputies for one customer; more than one holiday planned ahead; weekdays off for one person (away dates do it); a choice of kinds for each person (the role decides); a count of "waiting for the customer" in My work (the queue has it); sharing out by itself; skills or languages of a teammate; own persons for follow-ups, emails to approve and service work; a table of all moves (the log has them); an email when something becomes late; a name beside the email of a teammate.

**Not proven:** times on the real D1 and the 10 ms of processor time on Cloudflare (the numbers above are from this PC); how often people really open the pages (the day of 2.3 million rows is a guess); dragging on touch screens; how the page feels with 300 lines; part 2, 5 and 6 are not built yet, so their files are read from `design.md`.

| Question for the founders | Built when nobody answers |
|---|---|
| 1. Who is the lead of the customers you have now? | Nobody. Share out offers "customers without a lead" first and does it in one go |
| 2. May an admin set the limit and the away days of others? | No, only an owner. Everybody sets their own away days |
| 3. End the email for each task and each chat, and send one each morning? | Yes, with the switch to have them back |
| 4. Should people with "bookings" also get calls? They can not save an outcome today | No. It would be a change of access |
| 5. Do you want a new role for people who only apply (the Apply queue and the pack, no settings, no other customer data)? | Not built. Until then who applies needs "admin" and sees every customer |

## Changed after the attack
- **Rows:** the draft counted from plans. D1's own engine says 8,700 for My work, not 5,200, and 18,100 for Team view, not 8,900. Reading the whole list every 10 minutes would have used most of the free day; now every 60, with small reads between.
- **Paused customers pushed work out.** The limit of 300 came before the check who may be worked for: in the test 21 of 288 real roles of one person vanished and 5 of the first 20 lines could not be done. Now sorted out first. Roles that are over are no longer counted as work.
- **Two calls in place of three,** and the check no longer reads 770 KB of profiles. **Doubled work out:** the software's follow-up task, the fold "Today" in Customers.
- **"Who applied" has its own column** (`applications.recorded_by`). In the draft it overwrote the role's person, so follow-ups stayed for ever with whoever pressed the button. They are the lead's now.
- **The own person is never the lead.** The draft moved only roles when a lead changed, not messages and calls, and nothing for a customer who had no lead.
- **Cut:** weekdays off for each person (every Friday a person's work would have jumped away), the choice of kinds, two switches that did nothing, the log line "Work shared out". Irish public holidays do count: the code knows them.
- **Emails told as they are:** three kinds with a clear receiver. The draft promised one a day and forgot the hourly digest and the 4-hour reminder.
- **Hidden breaks found:** a body of 500 roles is bigger than `readJson` allows; `tracking_id` is unique; giving roles would have made the tool and the customer's page read again; a chat whose person left stood on no list; a take from My work would have answered 409.
- **For the person who applies all day:** "Next" after each role, roles of one customer together, no take by accident, outcome buttons on calls. **Three pull requests in place of two,** so Team view can be built beside part 8.
