# Scrape Studio and Operations

Scrape Studio is the team's own scraper (repository `deepakshebani/scrape-studio`). It reads employers' own career pages and job
systems, checks that each job is really open, and finds the hiring contacts of those employers. This page is the contract between
the two: what Scrape Studio sends, what it gets back, and what the team does with it in **Operations > Jobs found**.

Code: `server/scrape-studio.mjs`, `dist/staff-jobs-found.js`, migration `0047`. Check: `server/check-scrape-studio.mjs`.

## Who does what

| Part | Does | Never does |
| --- | --- | --- |
| Scrape Studio (a team computer) | Finds jobs and hiring contacts, checks them, sends them here, fetches the team's requests | Sees a customer, writes to anybody, applies for a job |
| Operations | Keeps the list, shows it to the team, takes requests, puts a job on a customer's list | Scrapes, sends anything about a customer back |
| The team | Decides which job goes to which customer | |
| The agent that prepares applications | Reads the same list (`GET /api/agent/jobs`) and prepares roles that fit a customer | Applies on LinkedIn, Indeed or Glassdoor |

Scrape Studio runs on a team computer that nobody can call from outside. So it always makes the call: it brings jobs, and takes the
team's requests along in the answer.

## The key

An owner makes it in **Operations > Team > Apply Desk agents**: any name, and **What it opens** = **Scrape Studio only**. The key is
shown once. Paste it in Scrape Studio under Connections, GradHarbour, Agent key. It works for 90 days; the owners get an alert 14
days before it ends.

A Scrape Studio on a server makes its key itself and shows only the **code** of it (the SHA-256 that is kept here in any case). An owner
types that code into the same form, under **Code of its own key**. Then no key is shown, copied or sent, and the studio connects by itself.
A code counts once: after a key was revoked or has ended, the studio makes a new one and shows a new code.

This key opens the routes on this page and the hiring-contact routes in [AGENT-LINK.md](AGENT-LINK.md). Every route about a customer
answers it with `403`, whatever it asks for. Send it as `Authorization: Bearer gha_...` over https.

## Jobs in: `POST /api/agent/jobs`

```json
{"event": "jobs", "jobs": [{"id": "greenhouse:acme:101", "title": "...", "company": "...", "url": "https://..."}],
 "gone": [{"id": "lever:globex:7", "how": "closed", "reason": "The page says the job is closed.", "url": "https://..."}],
 "read_since": "2026-12-23T09:30:00Z", "open": 1165}
```

At most **50 jobs and 50 gone** in one post, and 128 KB. Leave out the text of the advert: it is not kept, and a post with it is
refused (`413`). Fields that are not listed below are ignored, so the webhook's `id`, `sent_at`, `project`, `part` and `parts` may
stay in.

| Field of a job | Kept as | Rule |
| --- | --- | --- |
| `id` | up to 120 characters | Needed. Comes back in `rejected` |
| `title`, `company` | up to 160 | Needed |
| `url` | up to 2,000 | Needed, `https` only. Two links that differ only in tracking are the same job. One job is kept per address: an employer whose adverts all sit on one careers page shows as one job, so send each advert's own link where there is one |
| `verdict` | | Only `"true"` (or left out) comes in |
| `domain` | the employer's website | Joins the job to its hiring contacts. Left out for a job site's own address |
| `place`, `mode`, `type`, `pay`, `department`, `apply_url`, `found_on`, `system`, `agency` | as sent, shortened | |
| `posted`, `until`, `first_seen` | days | The newest come first: `posted`, else `first_seen` |
| `checked_at` | time | A later look alone is no change |

`gone` says that a job is over: `how` is `closed` (the employer closed it) or `dropped` (it no longer counts). It is found by its
`url`. When a customer's role in the Apply queue has the same advert and is still to do, its row says "Advert closed" (only for
`closed`), until somebody sees the posting open again. No role closes by itself.

`read_since` is the time since when every source has been read. `open` is how many open jobs should be here now, without the refused
ones. When the two sides differ by more than 2 percent (and more than 5), Operations says so on the page.

**Say "I was here" at least once a day**, also when there is nothing new: an empty post (`jobs: []`) with `read_since` and `open`.
After three days without a word the owners get an alert.

The Test button: `{"event": "ping"}` answers `{"ok": true, "asks": [...]}` and changes nothing.

### The answer

```json
{"ok": true, "counts": {"created": 12, "updated": 3, "unchanged": 35, "closed": 1, "dropped": 0, "rejected": 1},
 "rejected": [{"id": "x", "reason": "no-link"}], "asks": [{"id": 7, "kind": "search", "value": "Data Analyst", "place": "Galway", "askedAt": "..."}]}
```

A post can be sent again as it is: nothing is doubled. Reasons in `rejected`: `no-id`, `no-title`, `no-company`, `no-link` (not https,
or no link), `not-checked` (the verdict is not "true"), `duplicate` (the same advert twice in one post). A refused job is not kept;
do not send it again until it changed.

| Status | Meaning |
| --- | --- |
| `401` | The key is wrong, was revoked or has ended |
| `403` | The key does not open this |
| `413` | Too many jobs, or too much text. Send smaller posts |
| `422` | Something in the post is wrong; `error` says what |
| `429`, `5xx` | Try the same post again later |

### The whole list

Normal posts carry only what is new, changed or gone. Send the **whole list** after a new connection, and when the team asks to read
everything again (`kind: "project"`). It repairs both sides: a job that closed while Scrape Studio was not there would otherwise stay
open here.

1. Take the time now. Put it in `full` in every post of this list.
2. Send every open job, 50 at a time.
3. Finish with `"full": "<the same time>", "end": true, "open": <all jobs of the list, without the refused ones>` (`jobs` may be empty).

`full.here` in each answer says how many jobs of this list have arrived. With `end`, and only when as many are here as `open` says,
every job that is not in the list is taken out (`dropped`). Otherwise nothing is taken out: send what is missing, then `end` again.
Jobs that came or changed after the time in `full` stay. A list that started earlier than another never undoes it.

## The team's requests: `asks`

The team asks in **Jobs found > Requests**. Waiting requests come with every answer of `POST /api/agent/jobs`, and from
`GET /api/agent/scrapes` (`{"asks": [...]}`), at most 20.

| `kind` | `value` | `place` | Do this |
| --- | --- | --- | --- |
| `project` | empty | empty | Read every source of the project again, then send the whole list |
| `employer` | a website (`acme.ie`) or the https address of a careers page | empty | Add this employer to the project and read it |
| `search` | a job title | a place, or empty | Search for this job |
| `contacts` | a website | empty | Find the hiring contacts of this employer and send them |

Say how it goes with `POST /api/agent/scrapes/<id>`: `{"state": "taken"}` when you start, then `{"state": "done", "found": 14,
"message": "..."}` or `{"state": "failed", "message": "The site does not let robots in."}`. The team reads the message, so write it in
plain words (up to 300 characters). `409` means that the request was cancelled or is over: stop. A request that is not taken keeps
coming; one that was taken does not come again.

A request never holds a customer's name or email address: the form refuses an email address and says why. Scrape Studio does not read
LinkedIn, Indeed or Glassdoor, and the form refuses their addresses.

## Hiring contacts

They come through `POST /api/agent/contacts`, with the do-not-contact list back from `GET /api/agent/contacts/optouts`
([AGENT-LINK.md](AGENT-LINK.md)). Send the do-not-contact list first, in both directions. Only one tool may send contacts.
**Jobs found > HR emails** shows all of them. Nobody is written to by software: a team member writes, by hand, about a role that was
sent (**Hiring contacts** has the drafts).

## Jobs out: `GET /api/agent/jobs`

For the agent that prepares applications. `?status=open|closed|dropped|all` (open when left out), `&since=<ISO time>`, `&after=<id>`,
`&limit=1..300`. The answer is `{"jobs": [...], "next": {"since": "...", "after": 123} | null}`, oldest change first. To follow the
list, keep the last `next` or the `updatedAt` of the last job, and ask with `status=all`: a closed or dropped job comes again with its
new status. `byHand` is true for adverts on LinkedIn, Indeed and Glassdoor: only a person applies there.

A job here is a line in a list, not a match. It becomes a customer's role when the agent syncs it as a `match` for that person, with
the rules of [AGENT-LINK.md](AGENT-LINK.md), or when a team member presses **Add to ...'s list**.

## What the team sees

**Operations > Jobs found** (owner and admin):

- **Jobs:** search, place, and **For**: one customer with a live service that finds jobs. Then only jobs whose title has all words of
  one of their target roles are shown, without the ones on their list. Their town is offered as a filter, never applied by itself.
  **Add to ...'s list** makes a normal role in the Apply queue, where the team decides. Its notes stay empty, because the customer
  reads them. A job they applied for before is closed at once and the page says so.
- **HR emails:** every hiring contact, people before shared inboxes, with how sure the address is.
- **Requests:** ask Scrape Studio, see how it went, cancel.

## When something is wrong

| What you see | What it is | What to do |
| --- | --- | --- |
| "No key" on the page | No live key of the kind "Scrape Studio only" | An owner makes one and pastes it in Scrape Studio |
| Alert "Scrape Studio has not sent anything since ..." | Three days without a post | Open Scrape Studio on the team computer and look at its GradHarbour connection |
| "Scrape Studio has 1,400" beside our number | The two lists differ | Requests: **Read every employer again** |
| A request stays "Waiting" | Scrape Studio has not run since | Start it, or look at its schedule |

## What is stored

`job_finds` (one row per advert, never its text), `scrape_requests`, and `agent_keys.scope`. None of it is customer data. The daily
clean-up deletes closed and dropped jobs after 60 days, open ones that no change and no whole list has named for 180 days, and
finished requests after 90 days (`server/retention.mjs`). `job_finds` is not in the daily backup: a whole list brings it back.
