# Dashboard workflow: the step order

Ported from the job-hunt method the team already uses (job-hunt-cloud/docs/dashboard_workflow.md). Every Apply Desk agent
follows this, in this order, for one customer at a time. If anything else in this folder disagrees, this wins.

The customer folder is the only fact source. Every fact about the customer (name, titles, employers, dates, results,
education, skills, languages, permission, pay, contact) comes from `record.md`, `profile.md` and `answers.md` in that
folder, and from nowhere else. Every file an agent writes goes inside that folder.

## 1. Search and shortlist
Goal: find recent, strong-fit roles for this customer.
- Search Indeed, LinkedIn's public listings (last 7 days), Greenhouse, Ashby and Lever boards, and career sites of the
  employers that fit `profile.md` (targets, locations, seniority). Sources and methods: `method/sources.md`.
- Keep only roles that match the customer's target roles and locations in `profile.md`.
- Drop, with the reason, roles that need a language the customer has not named in their form or CV (German, French and
  the rest of the list in `applydesk/vendor/companies.py`), roles closed to the customer's permission (from `profile.md`
  and `answers.md`, for example citizen-only), roles too senior for the customer's level, closed postings, and
  duplicates already in the customer's `status.csv`.
- Dropped reasons are counted in the run summary: `fit`, `ats`, `closed`, `job-board`, `duplicate`, `language`,
  `right-to-work`.
Rules: English unless the customer names another language; no roles closed to their permission; no roles above their
level; no duplicates.

## 2. Read the job description
Goal: know exactly what the employer asks for before writing anything.
- Pull the full advert (`applydesk/vendor/jd_fetch.py`, or the Firecrawl search and scrape tools).
- Note the must-haves, years of experience, languages, location, salary and work pattern.
- Confirm the posting is still open before any CV is written. Closed, expired or redirected: stop, drop with `closed`.
- Find the apply route and run `python autopilot.py route <url>`. Its answer is one of `none`, `captcha`, `sign-in`,
  `account`, `code`, `unreadable`, `job-board`. Any answer except `none` is passed on to the website with the match, and
  a team member does that human step later. A role that needs a sign-in, an account, a CAPTCHA or a code is never skipped
  and never tried.

## 3. Build the tailored resume
Goal: one resume per job, true facts only, in the job's own language.
- Start from `base_resume.md`. Write with `prompts/resume_prompt_v5.md` and `method/resume_rules.md`.
- Real job titles from `record.md`, word for word, with the employer and dates unchanged, then one short role-fit
  bracket in the advert's language that is true to what the customer did.
- Summary of 40 words or fewer, three skill groups built from the advert's keywords, X-Y-Z bullets with real numbers
  from `record.md` only, 2 or 3 projects from the customer's own pool in `record.md`.
- Black text, plain words, max 2 pages. Never a visa, permission, nationality, date of birth or photo line.
- Build the files with the vendored tools in `applydesk/vendor/` through `python tailor.py build`.
Rules: true facts only; 2 pages max; no permission line on the CV; no invented tools, numbers, titles or dates.

## 3.5. Humanise the resume
Goal: every resume reads like the customer wrote it.
- Plain verbs, no AI-sounding words, no em dashes, varied bullet openings, numbers instead of adjectives.
- Run `applydesk/vendor/humanize_check.py` with the advert's keywords and fix everything it flags that is not the
  advert's own wording. Prompt: `method/prompts/humanise.md`.

## 4. Score with ATS Hound and refine
Goal: pass the keyword screen before anything is shown to the customer.
- Run ATS Hound against the advert (`method/ats_hound.md`). Minimum 60 (`core.ATS_FLOOR`); use every advert skill the record proves.
- Add only keywords that are true for the customer, then score again. At most 3 tries; after the third the role goes
  back as not ready (a team member decides), never with a score bought by untrue words.

## 5. Decide
Goal: the right person approves the exact CV.
- The cloud run never approves. A named team member approves on the Apply queue; the team always decides roles.
- A cover letter that is wanted is part of what is approved.

## 6. Cover letter (only when the form has a letter field)
- 220-300 words, tailored, from `record.md` only (`method/prompts/cover_letter.md`). Never a short note.

## 7. Apply on the employer's own site
Goal: a complete, accurate application, made by a team member from the Apply queue with the apply-assistant.
- Open the employer's own application page in Chrome, keep that tab visible, upload the approved CV (and letter).
- Always fill Education. Answer standard questions from `answers.md`. Tick required consents; leave marketing, SMS and
  job-alert opt-ins unticked. Never guess gender or other demographic answers.
- Any sign-in, account, CAPTCHA or code step is a person's: the assistant stops, the team member marks the item
  Needs a person with the matching reason. Software never types a password or a code and never solves a CAPTCHA.
- Never send email. The final Submit is pressed by the team member, only when the item is Ready to apply with an
  approval on record.
How each portal is filled: `method/portal_playbook.md`.

## 8. Log
Goal: every application is on the dashboard the moment it goes in.
- After the confirmation page: Mark applied on the website (the follow-up date 7 days out is set automatically), then
  close the browser tab. The tracker sends records through `push/sync.py` only.

## 9. Monitor and follow up
- The website reads the customer's connected application mailbox every 60 minutes. Interview, assessment and
  information-request replies notify the team; rejections and confirmations are recorded only.
- Follow-ups are due 7 days after applying; drafts are for a person to send.

## Where each step shows on the Apply queue
The staff Apply queue has these sections, with these words, in this order:
New in the last hour · Scored · Closed or duplicate · Being prepared · Needs a person · Waiting on customer ·
Submitted, not confirmed · Sent with proof · Hiring contacts.
- Step 1 (search and shortlist): new roles land in New in the last hour, then Scored. Roles dropped as closed,
  duplicate, over the company cap (2 open per employer per customer) or at an employer where the customer has an
  interview go to Closed or duplicate.
- Step 2 (read the advert, find the route): Scored. A team member pastes a job link into "Can we apply here?" to see
  the route (`portal`, `account`, `job-board` or `closed`); the team takes every decision.
- Steps 3 to 5 (CV, humanise, ATS Hound, decide): Scored until a named team member approves, then Being prepared.
- Steps 6 and 7 (letter, apply): Being prepared. A sign-in, account, CAPTCHA, code or a required question without an
  approved answer goes to Needs a person; a step only the customer can do goes to Waiting on customer.
- Step 8 (log): Submitted, not confirmed until the page or the job mailbox confirms receipt, then Sent with proof.
  Proof is a thank-you page or ATS status with its screenshot, or the confirmation email; a confirmation number
  alone is not proof. Every field sent, the exact CV and the letter are kept with the proof, per customer, and are
  deleted with the customer.
- Step 9 (monitor): the confirmation email moves a role to Sent with proof; an interview reply pauses new roles at
  that employer.
- Outreach to hiring contacts lives on the contacts page (Hiring contacts links to it), not in the autopilot.

Answer memory: a form question answered once and approved by a named team member is reused for that customer only
when the question is exactly the same. Dropdowns and radio buttons take only one of their real options. A required
question without an approved answer stops the form and the role goes to Needs a person; nothing is guessed.

## Who does each step
1. coordinator: runs one customer's session, in this order.
2. scout: layer 1 (search). screener: layers 1 and 2 (filters, advert, route).
3. resume-writer: layer 3. resume-qa: layer 3.5 and the quality gate. ats-hound: layer 4.
4. cover-letter-writer: layer 6, only when the form asks for one.
5. A person approves (layer 5). apply-assistant: layer 7, used by a team member. tracker: layer 8 and sync.
6. inbox-monitor: layer 9, through the website.

Outreach (referral asks, recruiter emails, cold emails) is not part of the autopilot.
