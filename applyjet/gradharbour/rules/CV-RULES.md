# The rules for CVs and cover letters

**Who reads this:** every person and every agent who writes, edits or checks a CV or a letter for a customer of GradHarbour: `resume-writer`, `resume-qa`, `cover-letter-writer` and `quality-auditor` first of all. `PLAYBOOK.md` says how to find and apply, `COMPANY.md` who does what, `RUN.md` how one run goes.

**Where a guide of the folder says something else** (`docs/resume_rules.md`, `prompts/`, the skill `cv-forge`), this page wins for our customers. "Never invent" stays in all of them.

**They fit every profession:** software, sales, finance, accounting, healthcare, hospitality, engineering, marketing, administration, logistics and more. An example here shows the idea. It is not a text to copy.

**The goal:** the CV reads as if the customer wrote it on a good day, fits their own field, answers the advert in front of it, and holds nothing they cannot defend in an interview. 80 to 90 of 100 on the scorecard in part 6.

**(setting)** behind a rule: the team sets it for each customer in Operations. The value here is the standard. **(checked)**: `python tools/applyjet.py gates` stops the CV by itself when the rule is broken. The writer gets the settings of this customer with the prompt (`python tools/config.py prompt resume`), and `python gradharbour/truth.py rules --client <id>` shows them.

## 1. Know the field before you write

1. **Name the field and the level** from the confirmed facts: "graduate accountant", "senior sales executive", "staff nurse", "QA automation engineer". Write it at the top of your notes.
2. **Learn what employers of that field look for,** from the advert, and from two or three current adverts for the same role in Ireland when the field is new to you:
   - which **qualifications, licences and registrations** must stand near the top (ACCA, ACA, CIMA or QFA in finance; NMBI in nursing; Safe Pass in construction; the driving licence category in logistics);
   - which **systems and tools** the field names (SAP or Xero in finance, Salesforce or HubSpot in sales, Selenium or Playwright in software testing);
   - what **results** the field counts (targets and territory in sales, month-end close in accounting, patient load and ward in nursing, releases and defects in testing);
   - the **usual order and length** for the field and level. A graduate CV leads with education, an experienced one with experience, and some regulated fields put the registration first (setting: `gh.order`, by field; an own order of the team, `gh.sections`, counts first).
3. **Never use a CV of another field as a model.** A finance CV made from a testing CV with other words is not allowed. Start from this customer's facts and the norms of their field.
4. **You do not know the field well?** Say so in the report and keep the CV plain. Do not guess at jargon. Let the team ask the customer which terms and qualifications matter.

## 2. Facts first: this makes a CV human

A CV looks machine-made when it is general. It looks human when it has what only this person knows. The team asks the customer for these before the first CV, and they stand in the confirmed facts:

1. **Specifics, always:** the real products, services, clients (when allowed), systems, places, teams and problems, by name.
2. **One real example for each job:** a problem solved, a process improved, a customer or a patient looked after well, in their own words.
3. **A number only when the customer gave it** (checked). Many people do not count. Never ask them to guess, and never estimate one. A CV without numbers and with clear details is fine.

**Only the confirmed facts count** (checked): `profile/facts.md`, after a named person of the team confirmed it in Operations. A line that says "not confirmed" or "to be confirmed" is no fact. A search word that the customer wants to be found by is no skill.

Something is missing? Build the CV from what is confirmed. Write under `## Key Optimizations Summary` in the .md, which is never printed, the line `Missing from the customer: <what the advert wants and only they can tell>`. The team sees it beside the CV. Never fill a gap.

## 3. Writing, in every field

### Length and look
- **Up to 5 years of work: one full page. More: at most two full pages** (setting: `gh.length`, by experience; checked). A page two never has only education and certificates (checked): cut, or fill it with real work.
- **Order:** name, headline and contact, summary, core competencies, then experience, projects, education and certificates as the field and level want it, the skill groups near the end, and the small facts last. Licences near the top where the field needs one. The builder sorts the sections, and the team can switch a section off.
- **Contact in one line:** city, phone, email, short LinkedIn link (`linkedin.com/in/<name>`).
- **Headline:** the kind of work in 2 to 4 words, as the jobs prove it, such as "Sales and Customer Service" (setting: `gh.headline`: that, "Applying for:" and the title of the advert, the real title of the job now or of the last one, the real title with a word in brackets that says what fits, or none). The writer says the kind of work, without a rank, a number or a wish (checked), and the builder writes all the others.
- **A4, one clear font, no tables, columns, photos, icons or graphics.** The builder does it, and the Word file is read back to be sure (checked).

### Summary
- 2 or 3 sentences, 40 words at most (setting: `gh.summary`, 40 or 50; checked). No "I".
- The real title, the years only when the facts say them (checked), the 3 or 4 skills, systems or qualifications of this advert that the customer has, and one detail that shows the level of their work.

### Key skills
- 3 groups (setting: `gh.skills`, 3 or 4; checked), 5 to 9 skills in each.
- The names of the groups are the words of the advert and the field. Only skills that the facts prove (checked).

### Experience
- **The official title and the real dates, word for word** (checked), written as a job title is written: "Sales Assistant", not "sales assistant" (checked). Unclear, or more a task than a job? Keep it, and ask the customer for the exact title under `Missing from the customer:`. Never make a better one. A bracket behind the title only when the team allows it (setting: `gh.titles`), and never with a rank.
- **Write the bullets anew for each job.** Do not only put them in another order. Take the facts that answer this advert, say them in its words where that stays true, and put the best answer first.
- Each bullet: what they did, with what or for whom, and what it led to.
- The job now 4 to 6 bullets, earlier ones 3 to 5, old or unrelated ones one line or none (setting: `gh.bullets`, full or short; the most is checked).
- Begin with different plain verbs. Mix long and short sentences.
- "A, B and C" in one line of the CV at most (checked): better a pair, or a list behind a colon. No em dash. No "not only this but that". No two endings with -ing in one sentence.

### Projects and the last section
- The section is called "Projects", never "Selected Projects".
- "Additional Information" is always the last section. It has only the driving licence and the languages (checked), when they help for this advert. No interests, no references, no personal details (checked).
- **No wishes and no plans anywhere** (checked): no "willing to", "looking for", start date, notice period or availability, and no qualification that is only planned. The form asks for those. An exam that has begun is a fact.

### Words that a machine writes
Never use (checked): spearheaded, leveraged, utilised, orchestrated, seamless, robust, cutting-edge, dynamic, synergy, passionate, results-driven, proven track record, meticulous, adept, pivotal, instrumental, holistic, streamlined, innovative, game-changer, delve, foster, empower, elevate, in today's fast-paced. The whole list is `gradharbour/ai_tells.txt`, and `tools/humanize_check.py` has one of its own. Write a new word into `ai_tells.txt`.

### Never
- Never invent a skill, system, number, employer, title, date, degree, qualification, licence or project (checked).
- Never change a title or a date from the facts (checked). Never add a rank.
- Never write about a visa, a stamp, nationality, a birth date or marital status, and never add a photo (checked).
- Never leave a note of ours in the file (checked): "Key Optimizations Summary" is cut off when the Word file is made.
- Never give two customers the same wording (checked: a line that stands in the CV of another customer stops it).

## 4. Cover letters, in every field

- Every CV gets one, so that it is there when the form has a box for it (setting: `gh.letter`: always, when the advert asks, never). The form takes it only where there is a box.
- 220 to 300 words (checked), as the customer speaks. "I" is fine.
- Name the role and the company (checked). Two or three real facts that answer the advert, and one honest line about a must-have that they do not have.
- The person who sends it puts the whole text into the field at once, never key by key, and reads it back.

## 5. The checks before a CV is used

`python tools/applyjet.py gates <md> <jd> <docx> --id <id> --client <id>` does all of this and stops the CV when one fails. In the hourly run `python gradharbour/run.py check <client> <id>` builds the CV and calls it:

1. Every fact is confirmed. Titles, dates and degree are the official ones.
2. The words of the advert that the facts prove are in the CV, and none of the others. Share: 95% (setting: `resume.limits.keywords`), counted only over the words that the facts prove. Nobody has to write something untrue for a number.
3. The wording is human, the pages are right, and the Word file and the PDF read back whole.
4. No note of ours is in the text. The details of both files name only the customer: no program, no other author.
5. ATS score at least 85 (setting: `resume.limits.ats`: "minimum while applying is 85+", Deepak, 30 December 2026), aim 90 (`resume.limits.aim`). Only an owner may give one customer a lower one, 75 or 80 (Akshay, 2 January 2027). It never counts for everybody, and a CV still says only what the facts prove.
6. The scorecard below at least 80 (setting: `gh.audit`).

`python gradharbour/truth.py brief <id> --client <id>` says before the first line which words count, which do not, how many pages, and in which order (the hourly run prints it with `fit`). **After three versions that fail, a person takes the CV.**

What a tool cannot see, `resume-qa` reads: is the field right (part 1), and does it sound like this person? The checks compare words and numbers with the facts, they do not understand them. They do find a better rank or language level, a moved date, a degree that is not finished, a number whose line in the facts is about something else, and a bullet of which the facts know next to nothing. These still pass: a true number behind the wrong job, or for another thing with the same words ("sales up 21%" when the sales emails were opened by 21%), two true words put together to a skill that nobody has, a wrong sector, and an unknown name as the first word of a sentence. Read every number and every skill beside the line of the facts that it comes from.

## 6. The scorecard, 100 points

The gates score every CV with these fixed rules, and the team sees the score and the parts beside the CV. The Quality department scores some again after a run (`COMPANY.md`).

| Part | Points | Full points when |
|---|---|---|
| Truth | 20 | Every fact is confirmed, titles and dates are exact. **One invented fact and the CV has 0 and is not used** |
| The field | 15 | The qualifications of the field stand where they belong, its systems and terms are used, the order is right |
| This advert | 15 | Summary, skills and the first bullets of each job answer its must-haves in its words |
| Specific | 15 | Real names of products, systems, clients or places, and one real example in each job. Numbers only if given |
| Human | 15 | No banned word, different verbs and lengths, `humanize_check.py` is clean |
| Look and length | 10 | Pages, summary, skills and bullets as set, and the file reads back whole |
| Keywords and clean file | 10 | The ATS score is reached. Only the customer is author, no name of a tool, no note |

- **80 or more:** use it.
- **70 to 79:** only when the gap is something that the customer has not told us yet, and the line `Missing from the customer:` asks for it. With another lowest score: up to 10 points under it, and never under 70.
- **Under 70:** write it again.
- The general score of `tools/resume_audit.py`, which likes numbers, is noted and blocks nothing.

## 7. What is kept

- **Every application names the exact file that was sent:** the CV and its fingerprint (SHA-256) at GradHarbour. For LinkedIn Easy Apply it is the CV on the customer's LinkedIn: write its file name.
- **A CV that was sent is locked** and never built again. The next application gets a new one.

## How this page changes

A founder or Akash says "change the CV rule about X". The rule is changed on a branch, with a pull request, and merged when the checks pass. Add a line here. A number that is a setting is changed in Operations, not here. A rule that is checked has its test in `tests/test_truth.py`: change both.

- 2026-12-23: First version, after the founder's look at the first real CVs (60 to 74 points). Then: for every profession, numbers only when given.
- 2026-12-25: Moved here from `apply-desk/CV-RULES.md`. The gates check the rules now, and the numbers are settings. A letter has 220 to 300 words (before: 150 to 300). Years of work only when the facts say them, because every number is checked. What the checks cannot see stands in part 5. Later that day, after a try with a nurse: the checks compare language levels, dates of certificates, unfinished degrees and ranks inside a sentence too.
- 2026-12-30: Titles are written as titles. "Additional Information" is the last section, with the driving licence and the languages only. No wishes, plans or availability in a CV.
- 2027-01-02: An owner may give one customer a lowest ATS score of 75 or 80 (Akshay, for a founder's own profile). 85 stays for everybody else.
