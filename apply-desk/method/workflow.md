# The workflow in eleven steps

Ported from the job-hunt method (job-hunt-cloud/docs/workflow.md). The step order is `method/dashboard_workflow.md`; it
wins over this file. Everything here is for ONE customer, inside that customer's folder (`profile.md`, `record.md`,
`answers.md`, `base_resume.md`, `status.csv`, `jobs/`). Facts come from the customer folder only.

```mermaid
flowchart TD
  A[1. Search<br/>Indeed, LinkedIn, ATS boards, career sites] --> B[2. Shortlist<br/>filters + duplicate check]
  B --> C[3. Read the advert<br/>25 keywords, apply route]
  C --> D[4. Build the resume<br/>prompt v5 + rules + record.md]
  D --> E[5. Humanise]
  E --> F[6. Score<br/>every proven keyword, keyword match 60+]
  F -->|below target, max 3 tries| D
  F --> G[7. Length check<br/>2 pages max]
  G --> H[8. Sync to the website<br/>push/sync.py]
  H --> I[9. A person decides and applies<br/>Apply queue]
  I --> J[10. Mark applied<br/>follow-up +7 days]
  J --> K[11. Monitor the customer mailbox<br/>through the website]
```

## 1. Search (jobs posted in the last 7 days)
`python find_jobs.py <customer folder> --days 7` (add `--dry-run` to write only shortlist.csv). It combines the sources
in `method/sources.md`, applies the filters and drops duplicates. By hand, per source, see `method/sources.md`. Search
keywords come from the customer's target roles in `profile.md`, never from a fixed list.

## 2. Shortlist
Keep a job only if all hold:
- the language the advert needs is English, or one the customer named in their form or CV;
- no citizen-only, EU-only or clearance rule that the customer's permission in `profile.md` does not meet;
- the level fits the customer (years and title in `record.md`);
- still open; in a location from `profile.md`;
- not already in `status.csv` (same employer and a similar role).
Rank: employers the customer named first, then roles closest to their targets, then fit score 0-100.

## 3. Read the advert
`python applydesk/vendor/jd_fetch.py "<url>" > <customer folder>/jobs/<job_id>/jd.txt`. Note must-haves, years,
languages, location, salary and the apply route (Workday, Greenhouse, Ashby, Lever, iCIMS, LinkedIn Easy Apply, Indeed
Apply, email, other) and any sign-in. Run `python autopilot.py route <url>`. Then
`python applydesk/vendor/keyword_score.py extract <jd file>` for a starting list of 25 keywords; edit it so it holds the
advert's real skills and phrases (`method/prompts/jd_analysis.md`).

## 4. Build the resume
`python tailor.py prep <customer folder> <job_id>` writes the brief; write `jobs/<job_id>/resume.md` following
`prompts/resume_prompt_v5.md` and `method/resume_rules.md`, facts only from `record.md`, starting from `base_resume.md`.
Markdown format the builder expects:

```markdown
## Professional Summary
<40 words or fewer>

## Key Skills
- **Group 1:** comma list
- **Group 2:** comma list
- **Group 3:** comma list

## Professional Experience
**Real Title (Role-fit bracket) | Employer, City | Mon YYYY – Mon YYYY**
- bullet

## Projects
**Group name**
- **Project:** line of 15 words or fewer

## Education
- ...

## Certifications
- ...

## Key Optimizations Summary
- notes for the team (stays in the .md, never in the .docx)
```

## 5. Humanise
`applydesk/vendor/humanize_check.py` with the advert's keywords must print clean. See `method/prompts/humanise.md`.

## 6. Score
`python tailor.py build <customer folder> <job_id>` builds the DOCX and PDF, prints the keyword score, runs the humanise
check, the resume audit and ATS Hound. Every advert keyword the record proves is used. Keyword match (ATS Hound) 60 minimum
(`method/ats_hound.md`). Add a missing keyword only where `record.md` proves it. At most 3 tries (3 tries is the limit:
after the third failure the role is not built and a team member decides).

## 7. Length
2 pages or fewer: `applydesk/vendor/pagecount.py` (LibreOffice, no Microsoft Word needed).

## 8. Sync
`python autopilot.py guard <customer folder>` first (it checks what sync reads from the folder; sync then runs the same check on the exact records it sends), then `python push/sync.py` for this customer
(`push/AGENT-LINK.md`). Sync is the tracker: it sends the match, the CV with its ATS Hound score and the apply route.

## 9. A person decides, then applies
The customer (or a named team member under the customer's standing OK) approves the role and that exact CV on the
website. A team member applies from the Apply queue with the apply-assistant (`method/portal_playbook.md`).

## 10. Mark applied
After the confirmation page: Mark applied on the website; the follow-up date is set 7 days out.

## 11. Monitor the mailbox
The website reads the customer's connected application mailbox. See `.claude/agents/inbox-monitor.md`. Notify the team
only for interviews, assessments, information requests and anything needing action. Never relay one-time codes.

## Outreach
Not part of the autopilot. No referral asks, recruiter emails or cold emails.
