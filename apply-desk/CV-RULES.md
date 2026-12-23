# GradHarbour CV rules (the CV department's rulebook)

**Who reads this:** anyone, person or AI, who writes, edits or checks a customer's CV or cover letter. The
resume-writer, resume-qa and quality-auditor agents read it first. It sits next to `PLAYBOOK.md` (how to apply) and
`COMPANY.md` (who does what). Where it differs from `method/resume_rules.md` or `prompts/resume_prompt_v5.md`, this
file wins for CV quality; the "never invent" rules in all of them stay.

**How it changes:** a founder or Akash says "change the CV rule about X". The AI edits this file on a branch, opens a
pull request, merges it when the checks pass, and adds a line to the change log at the bottom.

**The goal:** every CV scores **80 to 90 out of 100** on the scorecard below, reads like the customer wrote it on a
good day, and contains nothing the customer cannot defend in an interview.

---

## 1. Before writing: get the facts that make a CV human

A CV looks AI-made when it is generic. It looks human when it has details only that person knows. So before the first
CV for a customer, the CV department collects these from the customer (in the customer's own words) and saves them in
`record.md` under "Proof I can use":

1. **Numbers, 3 to 6 of them**, each true and checkable by the customer. For example: how many test cases or scripts
   they automated, how long a regression run took before and after, how many defects they found or closed in a
   release, how many API endpoints, devices, markets or users they covered, team size they worked in or mentored.
   Approximate is fine if the customer says "about"; write "about 300", never a made-up exact figure.
2. **One specific story per job:** a real problem they found or fixed, named plainly (the product, the device, the
   bug), e.g. "found the crash that froze set-top boxes on channel change".
3. **Real product and project names** they are allowed to mention.

If the customer has not given these yet, the CV can still be built, but the run report must say "numbers missing" and
the hand-back list (PLAYBOOK step U) must ask the customer for them. Never fill the gap with invented numbers.

## 2. Writing rules

### Structure
- **Up to about 5 years' experience: one full page.** More than that: two full pages. Never a second page that holds
  only education and certificates; shorten until it fits, or fill page two with real content.
- Order: name and contact line, headline, summary, key skills, experience (newest first), projects (only if real),
  education, certifications.
- Contact line on **one line**: city, phone, email, LinkedIn as a short link (`linkedin.com/in/<name>`), never a link
  that wraps onto two lines.
- Headline: the customer's real current title. A role-fit word in brackets after it is fine, e.g.
  "QA Test Engineer (Test Automation)".

### Summary (2 or 3 sentences, 40 words or fewer)
- Real title, years of experience, the 3 or 4 tools this advert asks for that the customer has, and one real result
  with a number when the record has one.
- No "I", no "passionate", "results-driven", "dynamic", "proven track record", "leveraging", "seamless".

### Key skills (3 groups)
- Group names follow the advert's own wording. Only skills `record.md` proves. 6 to 9 per group.

### Experience bullets
- **Rewrite for each job, do not only reorder.** Read the advert, pick the customer's facts that answer it, and say
  them in the advert's words where that is still true.
- Each bullet: what they did, with what, and what changed (X-Y-Z). Aim for a number in **about half** the bullets,
  using only numbers from `record.md`.
- Current job: 4 to 6 bullets. Earlier jobs: 3 to 5. Very old or unrelated jobs: 1 line or leave out.
- Start each bullet with a different plain verb (built, tested, found, cut, wrote, ran, checked, led). No two bullets
  in a row start the same way.
- Vary sentence length. Mix short and longer bullets.
- No lists of three in more than one bullet. No em dashes. No "not only X but Y". No ", ensuring ..." tails.
- Name real things: the product, the device, the tool, the market.

### Words that make a CV look AI-written (never use)
spearheaded, leveraged, utilised, orchestrated, seamless, robust, cutting-edge, dynamic, synergy, passionate,
results-driven, proven track record, meticulous, adept, adeptly, pivotal, instrumental, holistic, streamlined (unless
with a number), innovative, game-changer, delve, foster, empower, elevate, in today's fast-paced.
The full list the checker uses is `applydesk/vendor/ai_tells.txt`; add any new word there too.

### Never
- Never invent a tool, number, employer, title, date, degree, certificate or project.
- Never change job titles or dates from `record.md`.
- Never put visa, stamp, nationality, date of birth, marital status or a photo on a CV.
- Never leave internal notes (like "Key Optimizations Summary") in the file sent to employers. The build removes that
  section; the auditor checks the PDF text to be sure.

## 3. Cover letters
- Only when the form asks for one or it clearly helps (small company, agency form with a letter box).
- 150 to 300 words, the customer's voice, "I" is fine. Name the role and company. Two or three real facts that match
  the advert, one honest line if a requirement is not met ("the role asks for more years than I have, but ...").
- Put long text into forms by setting the field value, never typing key by key, then read it back before submitting.

## 4. Scorecard (out of 100)

The resume-qa agent scores every CV before it is used; the quality-auditor re-scores a sample after each run.

| Area | Points | Full marks when |
|---|---|---|
| Truth | 20 | Every fact is in `record.md`; titles and dates match exactly. Any invented fact = the CV scores 0 and is not used. |
| Fit to this advert | 20 | Summary, skills and the first bullets of each job answer this advert's must-haves in its words. |
| Results and numbers | 15 | About half the bullets carry a true number or a concrete outcome. |
| Sounds human | 15 | No banned words, varied verbs and sentence length, specific names, passes `humanize_check.py`. |
| Layout and length | 10 | One full page (or two full pages for 5+ years), contact on one line, ATS-safe, no empty page two. |
| Keyword match | 10 | ATS Hound 70+ (10), 60 to 69 (6), under 60 (not used). |
| Clean file | 10 | Customer is the only author, no tool or AI name in the metadata, no internal notes in the text, sensible file name. |

**Use the CV when it scores 80 or more.** 70 to 79: allowed only when the gap is numbers the customer has not given
yet, and the hand-back list asks for them. Under 70: fix it first.

## 5. Record keeping
- Every application records the **exact CV file** sent (path and SHA-256 in `status.csv`), including LinkedIn Easy
  Apply, where it is the CV saved on the customer's LinkedIn (write its file name).
- Keep each built CV in `jobs/<job_id>/` until the customer's service ends.

---

## Change log
- 2026-12-23: First version, written after the founder's review of the first real customer's CVs (scored 60 to 74):
  numbers interview before writing, one page up to 5 years, rewrite per job not reorder, contact on one line, banned
  words, 100-point scorecard, exact CV recorded for every application.
