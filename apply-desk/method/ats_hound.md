# ATS Hound

Ported from the job-hunt method (job-hunt-cloud/docs/ats_hound.md). ATS Hound is our offline ATS keyword scorer. It
reproduces an external CV-checker's score without a browser: validated on live runs (exact on every category count for the
pairs checked; the overall formula fits 50 live runs within 1 point).

```bash
python applydesk/vendor/ats_hound.py <customer folder>/jobs/<job_id>/resume.md <customer folder>/jobs/<job_id>/jd.txt
python applydesk/vendor/ats_hound.py <resume .docx> <jd .txt> --json
```

Targets: 60 minimum (`core.ATS_FLOOR`), with true keywords only; higher is better but never at the cost of truth. 60, not
85 (company audit item 60, 16 Dec 2026): on real pilot jobs truthful tailored CVs scored 60-93 (median 78) and 85 was only reachable
by copying advert words. The customer sees this as "Keyword match", a guide, not a pass mark. `tailor.py build` runs it for you and records the score
that sync sends with the CV.

## How it scores

| Part | Rule |
|---|---|
| Technical Skills | Dictionary terms (tools, hard skills, industries) found in the advert. Score = sum of min(CV count, advert count) divided by the sum of advert counts. Repeating a term more than the advert does earns nothing. |
| Abilities | Same, over a soft-skill dictionary. |
| Other Keywords | Every non-dictionary word of 3+ letters that appears 3+ times in the advert, minus a short stoplist. |
| Title | One job-title word from the advert (often an odd one). Worth about 2 points. |
| Degree | Only if the advert asks for a bachelor's: the CV must contain the token BSc or BA. Other spellings are not recognised. Worth about 10 points. |
| Overall | 24.7 + 64.0 x pooled + 2.0 x title + 10.2 x degree, with pooled = (1.278 x tech hits + ability hits + 0.083 x other hits) / (the same weights x advert totals). |
| Ignored | Upper and lower case, contact details, word count, number of metrics. |

Matching is whole-word and case-insensitive; phrases overlap ("inside sales" also counts "sales"); dots split words.

## What this means for tailoring
- Technical Skills dominate: each missing tech keyword is worth about 1.3x an ability keyword and about 15x an "other"
  keyword. Use the gains list the tool prints.
- The scorer counts boilerplate too (equal-opportunity text, benefits, the employer's name). Do not chase words like
  those unless they are true and natural.
- Degree blind spot: when the advert requires a bachelor's, the scorer cannot see a degree written another way and drops
  about 10 points. Write BSc or BA only when `record.md` has exactly that degree; never otherwise. Real portals read the
  structured Education fields, so this is a scorer quirk, not a real problem.
- True facts only. Stop at the honest ceiling. Never buy points with a keyword `record.md` does not prove.

## Bullet quality (X-Y-Z)
Each experience bullet scores 0.25 x action and scope + 0.45 x measured result + 0.30 x method (by, using, through, via,
with, across), minus penalties: duty phrasing ("Responsible for", "Helped", "Worked on") -40, over 35 words -25, the same
opening verb in 3 bullets in a row -15. Years and software versions do not count as results. Target 75 or more. Fix a
low bullet only with a true number or method from `record.md`.
