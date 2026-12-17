# Resume house rules

Ported from the job-hunt method (job-hunt-cloud/docs/resume_rules.md). These extend `prompts/resume_prompt_v5.md`. Where
they conflict, these win; `method/dashboard_workflow.md` wins over both. Everything about the customer comes from their
`record.md` and nowhere else.

## Truth
- True facts only, from `record.md`. Never invent tools, metrics, clients, team sizes, titles, dates or experience.
- Keep real job titles, employers and dates. A **role-fit bracket** after the real title is allowed and encouraged,
  for example `Account Manager (Client Account Management) | Employer`. Never replace the real title (employers verify
  titles). Pick the bracket fresh for each advert, in the advert's language, and only if it describes real work. Never
  imply seniority, team size or a function the customer did not have.
- Never copy a title from a base resume that `record.md` does not show.
- Skills lines may name methods the customer learned in their studies or projects, only if `record.md` says so; list
  those in the Key Optimizations Summary so the team can confirm them.
- Portal work-history fields use the plain real title, no bracket.
- No visa, permission, nationality, date of birth or photo on a CV or cover letter. Those answers belong to portal
  questions and come from `answers.md`.
- Years of experience: say what `record.md` supports, rounded down, never more.

## Detail pool (GradHarbour, 17 Dec 2026)

- When the client has a detail pool with confirmed facts, it is the truth source: `pool_record.md` replaces `record.md`.
- Only `confirmed` pool facts may appear in a CV or cover letter. `unconfirmed` facts are listed as NOT confirmed and a
  number from them is a red flag; `rejected` facts never leave the platform.
- The brief's "Picked from the detail pool" section names 2–3 projects, skills and bullets with a reason each. Use them;
  if one does not fit, ask the team to swap it on the job (Detail pool > Picks per job) rather than writing another.

## Structure
- Summary: 40 words or fewer, no "I", opens with the target title.
- Key Skills: 3 groups, using the advert's exact wording, each skill true.
- Bullets per job: as many as `record.md` supports for that job, more for the most relevant and recent job, fewer for
  older ones; each in Google X-Y-Z form: "Accomplished X, as measured by Y, by doing Z". Plain verbs, numbers over
  adjectives, no action verb used more than twice.
- Projects: 2 or 3 chosen from the customer's own pool in `record.md`, grouped in the advert's language, each line 15
  words or fewer. If `record.md` lists no projects, leave the section out.
- Education: every degree in `record.md`, newest first.
- Certifications: only those in `record.md`.
- `## Key Optimizations Summary` at the end: what you changed, what the team should confirm, what you did not claim.
  Include a fit table (`| Advert requirement | Resume evidence | Keep / strengthen / gap |` for the top 8 requirements,
  with a one-line verdict), a keyword map (Already supported, Added with the real evidence behind it, Do not claim) and,
  for each gap, one honest way to cover it. It stays in the `.md` and never goes in the `.docx`.

## Humanise (before scoring)
- No AI-sounding words unless the advert itself uses them: spearheaded, leveraged, utilised, synergy, seamless, robust,
  dynamic, results-driven, passionate, orchestrated, fostered, impactful, pivotal, cutting-edge, delve, empower,
  elevate, streamline, unlock, holistic, meticulous.
- Plain verbs: ran, built, grew, sold, booked, cut, won, managed, set up, wrote, led.
- No em dashes. Vary bullet openings and lengths. No comma-stacked list bullets.
- It must read like the customer describing their own work. `applydesk/vendor/humanize_check.py` must say clean. It
  also flags "not X, but Y" reveal openers, lists of three in more than one line, stacked ", -ing" clause tails,
  same-length sentences and the same bullet opener twice in a row. The word list is `applydesk/vendor/ai_tells.txt`.
- Evidence and bullet recipes behind these rules: `method/strong_resume.md`.

## Scoring and length
- Advert keywords (the advert's top 25): use every one `record.md` proves (tailor.py lists them; the build fails while one is missing). Never
  add one the record does not prove.
- Keyword match (ATS Hound, `method/ats_hound.md`): `core.ATS_FLOOR` (60) minimum. Stop at the honest ceiling. Never
  write a degree name that is not exactly the customer's degree in `record.md` to beat the degree check.
- 2 pages maximum. Black text only. One column. `tailor.py build` fails a summary over 40 words and a Key Skills
  section that is not 3 groups. The look (classic, modern, serif) is fixed per customer; all three follow these rules.
- File metadata: the customer is the only author and no tool or AI name is in the Word or PDF file (`docmeta.check`;
  the build cleans the LibreOffice PDF first and fails on anything left).

## Strong-resume audit
- Top third sells the fit in 7 seconds: name, contact line in the body (not a Word header), a headline with the
  advert's exact title, a summary with the best true number.
- The advert's exact title appears in the headline or as the role-fit bracket.
- At least 60% of bullets carry a true number from `record.md`; 12-28 words each; no duty openers ("Responsible for",
  "Helped").
- Attach the DOCX to application forms (ATS parsers read Word best); the PDF only where a portal refuses Word. No
  tables or text boxes. Bullets are a plain "•"; tailor.py reads the built file back and fails it if anything is lost.
- `applydesk/vendor/resume_audit.py` against the advert: 85 or more and no red flags. A claim or number that
  `record.md` does not show is a red flag: remove it, never re-word it to dodge the check.
- A job never splits across pages. If that leaves 2 or more blank lines at the bottom of page 1, fill them with more
  true skills from `record.md`.
- Never rewrite a CV for a job that was already applied to: it stays as sent.

## Files
- Source: `<customer folder>/jobs/<job_id>/resume.md`; output beside it, built by `tailor.py build`.
- File names carry no role codes and no words like "final".
