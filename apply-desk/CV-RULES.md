# GradHarbour CV rules (the CV department's rulebook)

**Who reads this:** anyone, person or AI, who writes, edits or checks a customer's CV or cover letter. The
resume-writer, resume-qa and quality-auditor agents read it first. It sits next to `PLAYBOOK.md` (how to apply) and
`COMPANY.md` (who does what). Where it differs from `method/resume_rules.md` or `prompts/resume_prompt_v5.md`, this
file wins for CV quality; the "never invent" rules in all of them stay.

**These rules fit every profession.** GradHarbour customers come from any field: software, sales, finance,
accounting, healthcare, hospitality, engineering, marketing, admin, logistics and more. Nothing here is written for one
job type. Examples are labelled as examples; they show the idea, they are not a template to copy.

**How it changes:** a founder or Akash says "change the CV rule about X". The AI edits this file on a branch, opens a
pull request, merges it when the checks pass, and adds a line to the change log at the bottom.

**The goal:** every CV reads like the customer wrote it on a good day, fits the customer's own field, answers the
advert in front of it, and contains nothing the customer cannot defend in an interview. Target **80 to 90 out of 100**
on the scorecard in section 6.

---

## 1. Know the customer's field before writing

1. **Name the field and level** from `profile.md` and `record.md`: e.g. "graduate accountant", "senior sales
   executive", "staff nurse", "QA automation engineer". Write it at the top of your working notes.
2. **Learn what employers in that field look for**, from the advert itself and, if the field is new to the team, from
   two or three current adverts for the same role in Ireland. Note:
   - which **qualifications, licences or registrations** must be visible near the top (examples: ACCA/ACA/CIMA or QFA
     in finance and accounting, NMBI registration in nursing, Safe Pass in construction, a driving licence category in
     logistics);
   - which **systems and tools** that field names (examples: SAP or Xero in finance, Salesforce or HubSpot in sales,
     Selenium or Playwright in software testing);
   - what **results** that field counts (examples: targets and territory in sales, month-end close and reconciliations
     in accounting, patient load and ward type in nursing, releases and defects in testing);
   - the **usual section order and length** for that field and level (a graduate CV leads with education; an
     experienced hire leads with experience; some regulated fields put registrations first).
3. **Never reuse another field's CV as a template.** A finance CV built from a QA CV with words swapped is not allowed.
   Start from the customer's own record and that field's norms.
4. If the team does not know the field well, say so in the run report and keep the CV plain and factual rather than
   guessing at jargon. Ask the customer which terms and qualifications matter in their field.

## 2. Facts first: what makes a CV human

A CV looks AI-made when it is generic. It looks human when it has details only that person knows. The CV department
asks the customer for these before the first CV, and saves the answers in `record.md` under "Proof I can use":

1. **Specifics, always:** the real products, services, clients (when allowed), systems, places, teams and problems
   they worked on, named plainly.
2. **One real example per job** of something they did that mattered, in their words (a problem solved, a process
   improved, a customer or patient situation handled well).
3. **Numbers only if the customer gives them.** Numbers help, but many people do not track them. Never ask the customer
   to guess, and never invent or estimate one. A CV with no numbers but clear specifics is fine.

If something is missing, build the CV from what is confirmed and add the gap to the customer's hand-back list
(PLAYBOOK step U). Never fill a gap with invented content.

## 3. Writing rules (all fields)

### Length and layout
- **Up to about 5 years' experience: one full page.** More: two full pages. Never a second page that holds only
  education and certificates; cut until it fits, or fill page two with real content.
- Order: name and contact line, headline, summary, key skills, then experience and education in the order that suits
  the field and level (section 1.2). Add a registrations / licences line near the top when the field needs one.
- Contact line on **one line**: city, phone, email, and a short LinkedIn link (`linkedin.com/in/<name>`).
- Headline: the customer's real current or most recent title. A role-fit word in brackets is fine.
- A4, one clear font, no tables, columns, photos, icons or graphics (ATS-safe).

### Summary (2 or 3 sentences, 40 words or fewer)
- Real title, rough years of experience, the 3 or 4 skills, systems or qualifications this advert asks for that the
  customer has, and one specific detail that shows the level of their work.
- No "I". None of the banned words below.

### Key skills (3 groups)
- Group names follow the advert's and the field's own wording. Only skills `record.md` proves. 5 to 9 per group.

### Experience bullets
- **Rewrite for each job, do not only reorder.** Read the advert, pick the customer's facts that answer it, and say
  them in the advert's words where that is still true.
- Each bullet: what they did, with what or for whom, and what it led to. Use a number only when `record.md` has one.
- Current job: 4 to 6 bullets. Earlier jobs: 3 to 5. Old or unrelated jobs: one line, or leave out.
- Start bullets with different plain verbs. Vary sentence length; mix short and longer bullets.
- No "A, B and C" lists in more than one line (the checker flags them as AI-sounding): prefer pairs, or a list after a
  colon. No em dashes. No "not only X but Y". No ", -ing ..." tails stacked in one sentence.

### Words that make a CV look AI-written (never use)
spearheaded, leveraged, utilised, orchestrated, seamless, robust, cutting-edge, dynamic, synergy, passionate,
results-driven, proven track record, meticulous, adept, pivotal, instrumental, holistic, streamlined, innovative,
game-changer, delve, foster, empower, elevate, in today's fast-paced.
The full list the checker uses is `applydesk/vendor/ai_tells.txt`; add any new word there too.

### Never
- Never invent a skill, system, number, employer, title, date, degree, qualification, licence or project.
- Never change job titles or dates from `record.md`.
- Never put visa, stamp, nationality, date of birth, marital status or a photo on a CV.
- Never leave internal notes (like "Key Optimizations Summary") in the file sent to employers. The build removes that
  section; the auditor checks the PDF text to be sure.
- Never send two customers the same wording. Each CV comes from that customer's own record.

## 4. Cover letters (all fields)
- Only when the form asks for one or it clearly helps.
- 150 to 300 words, the customer's voice, "I" is fine. Name the role and company. Two or three real facts that match
  the advert, and one honest line if a requirement is not met.
- Put long text into forms by setting the field value, never by typing key by key; read it back before submitting.

## 5. Checks before a CV is used
1. Every fact is in `record.md`; titles and dates match exactly.
2. The field check from section 1 is done: required qualifications or registrations are visible, the field's systems
   and terms are used correctly.
3. `tailor.py build` passes the humanise check and the keyword minimum, and the page count is right.
4. The PDF text has no internal notes; the file metadata names only the customer.

## 6. Scorecard (out of 100)

The resume-qa agent scores every CV before it is used; the quality-auditor re-scores a sample after each run.

| Area | Points | Full marks when |
|---|---|---|
| Truth | 20 | Every fact is in `record.md`; titles and dates match exactly. Any invented fact = the CV scores 0 and is not used. |
| Fits the customer's field | 15 | Field norms from section 1 are followed: qualifications shown where expected, correct terms, right section order. |
| Fits this advert | 15 | Summary, skills and the first bullets of each job answer this advert's must-haves in its words. |
| Specific and concrete | 15 | Real names of products, systems, clients or places; one real example per job; numbers only if given. |
| Sounds human | 15 | No banned words, varied verbs and sentence length, passes `humanize_check.py`. |
| Layout and length | 10 | One full page (or two full pages for 5+ years), contact on one line, ATS-safe, no empty page two. |
| Keyword match and clean file | 10 | ATS Hound 60+; only the customer as author; no tool or AI name; no internal notes. |

**Use the CV when it scores 80 or more.** 70 to 79: allowed only when the gap is detail the customer has not given
yet, and the hand-back list asks for it. Under 70: fix it first. The platform's own audit score (which rewards numbers)
is recorded but does not block a CV that scores 80+ here.

## 7. Record keeping
- Every application records the **exact CV file** sent (path and SHA-256 in `status.csv`), including LinkedIn Easy
  Apply, where it is the CV saved on the customer's LinkedIn (write its file name).
- A CV that was sent is locked and never rebuilt; a new version gets a new build for the next application.

---

## Change log
- 2026-12-23: First version, after the founder's review of the first real customer's CVs (scored 60 to 74).
- 2026-12-23: Made the rules fit every profession (section 1: know the field before writing; no reusing one field's CV
  for another). Numbers are optional: use them only when the customer gives them; specific detail instead. Scorecard
  updated to match.
