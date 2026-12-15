# Prompt: advert analysis

Ported from job-hunt-cloud/prompts/jd_analysis.md. Use after `applydesk/vendor/jd_fetch.py`. Paste the advert where marked.

---
You are screening a job advert for one customer. Their facts are in their own folder (`record.md`, `profile.md`,
`answers.md`) and nowhere else.

Return JSON only:
{
  "company": "", "title": "", "location": "", "work_model": "onsite|hybrid|remote",
  "seniority": "junior|mid|senior", "years_required": 0,
  "languages_required": [], "permission_or_citizenship_rule": "",
  "salary": "", "apply_route": "Workday|Greenhouse|Ashby|Lever|LinkedIn Easy Apply|Indeed Apply|iCIMS|email|other",
  "needs_signin": true,
  "must_haves": [], "nice_to_haves": [],
  "keywords": ["exactly 25 skills or phrases as worded in the advert, most important first"],
  "fit": 0,
  "fit_reasons": [], "gaps": [],
  "decision": "build|skip", "skip_reason": "",
  "best_projects": ["2-3 names from the customer's own pool in record.md"],
  "summary_title": "the target title to open the resume summary"
}

Skip if: a language is required that the customer has not named in their form or CV, a permission, citizenship or
clearance rule closes the role to the customer (from their `profile.md` and `answers.md`), the role is too senior for
their level in `record.md`, the posting is closed, or it is outside the customer's locations.
A role that only offers Easy Apply or Indeed Apply is not skipped for that: it keeps the route `job-board`.

Advert:
<<<PASTE ADVERT>>>
